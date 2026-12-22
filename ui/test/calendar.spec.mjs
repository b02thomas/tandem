import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

const GOOGLE = 'googlecalendar:ca_demo';
// Today is Wednesday of this week, 11:00, so every test sees the same free and busy hours.
const open = async (page, { view = 'week', events, cards = [], settings = {} } = {}) => {
  await page.clock.install({ time: new Date(2026, 11, 23, 11, 0) });
  await page.goto('/?page=calendar');
  await expect(page.locator('.cal .ev').first()).toBeVisible();
  await page.evaluate(async ({ rows, cardRows, values, to }) => {
    const { apply, read, setSettings } = await import('/brain.js'); const { J } = await import('/core.js');
    if (Object.keys(values).length) await setSettings(values);
    for (const c of read('card')) await apply({ entity: 'card', op: 'delete', id: c.id });
    if (rows) { for (const e of read('event')) await apply({ entity: 'event', op: 'delete', id: e.id }); for (const data of rows) await apply({ entity: 'event', op: 'insert', data }); }
    for (const data of cardRows) await apply({ entity: 'card', op: 'insert', data });
    J.act['cal-view']({ dataset: { v: to } });
  }, { rows: events, cardRows: cards, values: settings, to: view });
};
const row = (page, id) => page.evaluate(async (x) => (await import('/brain.js')).read('event').find((e) => e.id === x) ?? null, id);
const titled = (page, title) => page.evaluate(async (x) => (await import('/brain.js')).read('event').find((e) => e.title === x) ?? null, title);
const cardsNow = (page) => page.evaluate(async () => (await import('/brain.js')).read('card').map((c) => ({ id: c.id, status: c.status, edited: c.fields.edited_args ?? null, args: c.fields.args })));
const ev = (over) => ({ att: 0, hopTo: [], wk: 2, day: 2, start: 14, dur: 1, cat: 'work', src: 'tandem', title: 'Probe', id: 'ev_1', ...over });
const google = (over) => ev({ id: `${GOOGLE}:g1`, src: 'googlecalendar', title: 'Kundentermin', att: 3, ...over });
const at = async (page, date, hour) => {
  const col = page.locator(`.cal-daycol[data-date="${date}"]`), box = await col.boundingBox();
  const h0 = await page.evaluate(async () => (await import('/core.js')).J.S.calH0 ?? 7);
  return [box.x + box.width / 2, box.y + (hour - h0) * 46 + 1];
};
const drag = async (page, from, to) => {
  await page.mouse.move(...from); await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
};
const proposal = (action, over = {}, fields = {}) => ({
  id: 'c1', kind: 'calendar_change', src: 'googlecalendar', app: 'googlecalendar', agent: 'main', title: 'Termin', why: '', cta: 'Freigeben', tool: 'calendar_update', status: 'open',
  fields: {
    event: { action, title: 'Kundentermin', from: { date: '2026-12-23', start: '14:00', end: '15:00', minutes: 60, all_day: false }, to: { date: '2026-12-24', start: '16:00', end: '17:00', minutes: 60, all_day: false }, calendar: GOOGLE, calendar_name: 'Google Calendar · Work', guests: 3, weekly: false, fields: {}, conflicts: [], twins: [], ...over },
    editable: ['date', 'start', 'duration_min'], args: { event_id: `${GOOGLE}:g1`, date: '2026-12-24', start: '16:00' }, ...fields,
  },
});

test('dragging in free time opens the pop-up with that time, and saving keeps it in Tandem at once', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, { events: [] });
  await drag(page, await at(page, '2026-12-24', 13), await at(page, '2026-12-24', 14.5));
  await expect(page.locator('#cp [data-cp="start"]')).toHaveValue('13:00');
  await expect(page.locator('#cp [data-cp="end"]')).toHaveValue('14:30');
  await expect(page.locator('.ev-ghost')).toBeVisible();
  await page.keyboard.type('Zahnarzt');
  await expect(page.locator('.ev-ghost b')).toHaveText('Zahnarzt');
  await page.fill('#cp [data-cp="end"]', '15');
  await page.click('#cp [data-cpx="save"]'); // the click right after typing must not be lost to the repaint
  await expect(page.locator('#cp')).toHaveCount(0);
  await expect(page.locator('.ev', { hasText: 'Zahnarzt' })).toBeVisible();
  expect(await titled(page, 'Zahnarzt')).toMatchObject({ wk: 2, day: 3, start: 13, dur: 2, src: 'tandem' });
  await page.click('.cal-undo button');
  await expect(page.locator('.ev')).toHaveCount(0);
  expect(await titled(page, 'Zahnarzt')).toBeNull();
  expect(errors).toEqual([]);
});

test('an event for Google is only written after five seconds and can be taken back before', async ({ page }) => {
  await open(page, { events: [] });
  const add = async (title) => {
    await page.click('.page-h [data-dlg="event"]');
    await page.fill('#cp [data-cp="title"]', title);
    await page.click(`#cp [data-v="${GOOGLE}"]`);
    await expect(page.locator('#cp [data-cpx="save"]')).toHaveText('Freigeben und eintragen');
    await page.click('#cp [data-cpx="save"]');
    await expect(page.locator('.ev.wait', { hasText: title })).toBeVisible();
    expect(await titled(page, title)).toBeNull();
  };
  await add('Erster');
  await page.click('.cal-undo button');
  await expect(page.locator('.ev')).toHaveCount(0);
  await page.clock.runFor(8000);
  expect(await titled(page, 'Erster')).toBeNull();
  expect((await cardsNow(page)).map((c) => c.status)).toEqual(['dismissed']);
  await add('Zweiter');
  await page.clock.runFor(8000);
  await expect(page.locator('.ev:not(.wait)', { hasText: 'Zweiter' })).toBeVisible();
  expect((await titled(page, 'Zweiter')).id).toContain(`${GOOGLE}:`);
});

test('a Tandem event moves by dragging, grows at its lower edge, and undo puts it back', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, { events: [ev()] });
  const [x, y] = await at(page, '2026-12-23', 14.25);
  await drag(page, [x, y], await at(page, '2026-12-25', 16.25));
  await expect.poll(async () => { const e = await row(page, 'ev_1'); return [e.day, e.start, e.dur]; }).toEqual([4, 16, 1]);
  await expect(page.locator('.pn')).toHaveCount(0); // the end of a drag is no click
  await page.click('.cal-undo button');
  await expect.poll(async () => { const e = await row(page, 'ev_1'); return [e.day, e.start]; }).toEqual([2, 14]);
  const box = await page.locator('.ev').boundingBox();
  await drag(page, [box.x + 30, box.y + box.height - 3], [box.x + 30, box.y + box.height - 3 + 46]);
  await expect.poll(async () => (await row(page, 'ev_1')).dur).toBe(2);
  expect(errors).toEqual([]);
});

test('a dragged Google event waits for the approval, and the change can be dropped', async ({ page }) => {
  await open(page, { events: [google()] });
  await drag(page, await at(page, '2026-12-23', 14.25), await at(page, '2026-12-23', 16.25));
  await expect(page.locator('.ev.wait')).toBeVisible();
  await expect(page.locator('.pn .warn').first()).toContainText('3 Gäste werden benachrichtigt');
  expect((await row(page, `${GOOGLE}:g1`)).start).toBe(14);
  expect(await cardsNow(page)).toEqual([]);
  await page.click('[data-act="cal-revert"]');
  await expect(page.locator('.ev.wait')).toHaveCount(0);
  await page.click('.pn [data-m="30"]');
  await page.click('[data-act="cal-approve"]');
  await page.clock.runFor(8000);
  await expect.poll(async () => (await row(page, `${GOOGLE}:g1`)).start).toBe(14.5);
});

test('the side pane opens for an event even when it is turned off, and notes stay in Tandem', async ({ page }) => {
  await open(page, { events: [google()], settings: { rightOff: true } });
  await page.click('.ev');
  await expect(page.locator('#right .pn')).toBeVisible();
  await page.locator('.pn [data-ek="notes"]').click();
  await page.keyboard.type('Vertrag mitnehmen');
  // An agent changes something else meanwhile: the text and the caret stay.
  await page.evaluate(async () => {
    await (await import('/brain.js')).apply({ entity: 'event', op: 'insert', data: { id: 'x', title: 'Neu', wk: 2, day: 0, start: 9, dur: 1, cat: 'work', src: 'tandem' } });
    (await import('/core.js')).J.refresh();
  });
  await expect(page.locator('.ev')).toHaveCount(2);
  await page.keyboard.type(' bitte');
  await expect(page.locator('.pn [data-ek="notes"]')).toHaveValue('Vertrag mitnehmen bitte');
  await page.click('.pn [data-act="ag-done"]');
  await expect.poll(async () => { const e = await row(page, `${GOOGLE}:g1`); return [e.notes, e.done]; }).toEqual(['Vertrag mitnehmen bitte', true]);
  expect(await cardsNow(page)).toEqual([]);
  await page.click('.pn [data-act="cal-close"]');
  await expect(page.locator('#app')).toHaveClass(/right-off/);
});

test('an agent’s change shows as a proposal with old and new time, and an edited time is what gets approved', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, { events: [google()], cards: [proposal('update')] });
  await expect(page.locator('.ev')).toHaveCount(1); // only where it should go
  await page.click('.ev.wait');
  const card = page.locator('#right .apc');
  await expect(card).toContainText('Tandem bittet um Freigabe');
  await expect(card.locator('s')).toContainText('14:00 bis 15:00');
  await expect(card).toContainText('3 Gäste bekommen eine Nachricht von Google');
  await card.locator('[data-act="cc-edit"]').click();
  await card.locator('[data-cck="start"]').fill('17:15');
  await card.locator('[data-act="cc-ok"]').click();
  await page.clock.runFor(8000);
  await expect.poll(async () => { const e = await row(page, `${GOOGLE}:g1`); return [e.day, e.start, e.dur]; }).toEqual([3, 17.25, 1]);
  expect((await cardsNow(page))[0]).toMatchObject({ status: 'done', edited: { start: '17:15', duration_min: 60 } });
  expect(errors).toEqual([]);
});

test('declining an agent’s deletion keeps the event; "Prepared for you" shows the same card', async ({ page }) => {
  await open(page, { events: [google()], cards: [proposal('delete', { to: null }, { editable: [], args: { event_id: `${GOOGLE}:g1` } })] });
  await expect(page.locator('.ev.going')).toBeVisible();
  await page.evaluate(async () => (await import('/core.js')).J.go('ready'));
  await expect(page.locator('.acard .cc')).toContainText('Kundentermin');
  await expect(page.locator('.acard')).toContainText('Termin löschen');
  await page.evaluate(async () => (await import('/core.js')).J.go('calendar', { card: 'c1' }));
  await page.click('#right [data-act="cc-no"]');
  await expect(page.locator('.ev.going')).toHaveCount(0);
  await page.clock.runFor(8000);
  expect(await row(page, `${GOOGLE}:g1`)).not.toBeNull();
});

test('a change that failed comes back with its reason', async ({ page }) => {
  await open(page, { events: [google()], cards: [proposal('update', {}, { outcome: { state: 'failed', code: 'not_connected', reason: 'raw' } })] });
  await page.click('.ev.wait');
  await expect(page.locator('#right .apc')).toContainText('nicht verbunden');
});

test('overlapping events share the column, all-day events have their own row, Apple can only be read', async ({ page }) => {
  await open(page, { events: [ev(), ev({ id: 'ev_2', title: 'Zweite', start: 14.5 }), ev({ id: 'ev_3', title: 'Feiertag', start: 0, dur: 24 }), ev({ id: 'apple_calendar:a', src: 'apple_calendar', title: 'Uni', start: 9 })] });
  const [a, b] = [await page.locator('.ev[data-e="ev_1"]').boundingBox(), await page.locator('.ev[data-e="ev_2"]').boundingBox()];
  expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);
  await expect(page.locator('.cal-all .eva')).toHaveText('Feiertag');
  await page.click('.ev[data-e="apple_calendar:a"]');
  await expect(page.locator('.pn')).toContainText('nur gelesen');
  await expect(page.locator('.pn [data-ek="start"]')).toBeDisabled();
  await expect(page.locator('.pn [data-act="cal-del"]')).toHaveCount(0);
});

test('the pop-up stays in the window, names a clash and finds the next free time', async ({ page }) => {
  await open(page, { events: [ev()] });
  await page.setViewportSize({ width: 1100, height: 640 });
  await drag(page, await at(page, '2026-12-27', 14), await at(page, '2026-12-27', 15));
  const box = await page.locator('#cp').boundingBox();
  expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1100 && box.y + box.height <= 640).toBe(true);
  await page.fill('#cp [data-cp="date"]', '2026-12-23');
  await page.locator('#cp [data-cp="title"]').click();
  await expect(page.locator('#cp .warn')).toContainText('Probe');
  await page.click('#cp [data-cpx="free"]');
  await expect(page.locator('#cp [data-cp="start"]')).toHaveValue('15:00');
  await page.keyboard.press('Escape');
  await expect(page.locator('#cp')).toHaveCount(0);
});

test('the agenda shows the day as a focus timeline and fits a narrow window', async ({ page }) => {
  await open(page, { view: 'agenda', events: [ev({ title: 'Früh', start: 9 }), ev({ id: 'ev_2', title: 'Spät mit einem sehr langen Namen, der gekürzt werden muss' })] });
  await expect(page.locator('.ag-slot')).toHaveCount(2);
  await expect(page.locator('.now-sep')).toContainText('11:00');
  await expect(page.locator('.ag-slot.now')).toContainText('Spät');
  await page.click('.ag-slot [data-e="ev_2"][data-act="ag-done"]');
  await expect(page.locator('.ag-slot.done')).toHaveCount(1);
  await expect(page.locator('.pn')).toHaveCount(0);
  for (const width of [1512, 1100, 760, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const over = await page.locator('.ag').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over, `no sideways scrolling at ${width}`).toBeLessThanOrEqual(0);
  }
});

test('details of an older version move from the browser into the events, once', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 23, 11, 0) });
  await page.addInitScript((id) => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('tandem.agenda.meta.v1', JSON.stringify({ [id]: { notes: 'Alt', done: true }, unknown: { notes: 'bleibt' } })); } }, 'e4');
  await page.goto('/?page=calendar');
  await expect.poll(async () => (await row(page, 'e4'))?.notes).toBe('Alt');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('tandem.agenda.meta.v1'))).toBe(JSON.stringify({ unknown: { notes: 'bleibt' } }));
});

test('a mail opens the pop-up with its subject and text', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?page=inbox&thread=t3');
  await page.click('[data-act="ib-cal"]');
  await expect(page.locator('#cp [data-cp="title"]')).not.toHaveValue('');
  await expect(page.locator('#cp [data-cp="notes"]')).toHaveValue(/Architecture Sync/);
  await page.click('#cp [data-cpx="save"]');
  await expect(page.locator('#cp')).toHaveCount(0);
  await expect(page.getByText('Termin in dieser Mail')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a meeting link can be opened, a place cannot', async ({ page, context }) => {
  await open(page, { events: [ev({ hopIn: { kind: 'video', l: 'Join', url: 'https://meet.example.com/a' } }), ev({ id: 'ev_2', start: 16, title: 'Ort', hopIn: { kind: 'map', l: 'Navigate' } })] });
  await context.route('https://meet.example.com/**', (r) => r.fulfill({ body: 'ok' }));
  await page.click('.ev[data-e="ev_1"]');
  const popup = page.waitForEvent('popup');
  await page.click('.pn [data-act="hop-in"]');
  expect((await popup).url()).toBe('https://meet.example.com/a');
  await page.click('.ev[data-e="ev_2"]');
  await expect(page.locator('.pn [data-act="hop-in"]')).toHaveCount(0);
});

/* ---------- typing, live changes and clicks at the same moment ---------- */
// What an agent or a sync does: the store changes and the window repaints.
const poke = (page) => page.evaluate(async () => {
  await (await import('/brain.js')).apply({ entity: 'event', op: 'insert', data: { id: `x${Math.random()}`, title: 'Neu', wk: 2, day: 0, start: 9, dur: 1, cat: 'work', src: 'tandem', att: 0, hopTo: [] } });
  (await import('/core.js')).J.refresh();
});
const retype = async (page, field, text) => { await page.locator(field).click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(text); };

test('what was just typed is part of the approval that is clicked next', async ({ page }) => {
  await open(page, { events: [google()] });
  await page.click('.ev'); await page.click('.pn [data-m="30"]');
  await retype(page, '.pn [data-ek="title"]', 'Neuer Name');
  await page.click('[data-act="cal-approve"]');
  await expect.poll(async () => (await cardsNow(page)).map((c) => c.args)).toEqual([{ event_id: `${GOOGLE}:g1`, start: '14:30', title: 'Neuer Name' }]);
  await expect(page.locator('.cal-undo')).toHaveText(/wird in Google geändert/);
  await page.clock.runFor(8000);
  await expect.poll(async () => { const e = await row(page, `${GOOGLE}:g1`); return [e.title, e.start]; }).toEqual(['Neuer Name', 14.5]);
});

test('a button and another event work right after typing', async ({ page }) => {
  await open(page, { events: [ev(), google({ day: 3 }), google({ id: `${GOOGLE}:g2`, title: 'Anderer', day: 4 })] });
  await page.click('.ev[data-e="ev_1"]');
  await page.locator('.pn [data-ek="start"]').fill('16:00');
  await page.click('.pn [data-m="30"]');
  await expect.poll(async () => (await row(page, 'ev_1')).start).toBe(16.5);
  await page.click('.ev[data-e$="g1"]');
  await retype(page, '.pn [data-ek="title"]', 'X');
  await page.click('.ev[data-e$="g2"]');
  await expect(page.locator('.pn')).toHaveAttribute('data-ev', `${GOOGLE}:g2`);
  await expect(page.locator('.cal-undo', { hasText: 'verworfen' })).toBeVisible();
});

test('a typed date counts when the field is left, and undo goes back to the old one', async ({ page }) => {
  await open(page, { events: [ev({ day: 0 })] });
  await page.click('.ev');
  const field = page.locator('.pn [data-ek="date"]'), us = await page.evaluate(() => /^en/.test(navigator.language));
  await field.click({ position: { x: 14, y: 10 } });
  for (const part of us ? ['12', '24'] : ['24', '12']) { await page.keyboard.type(part, { delay: 60 }); expect(await row(page, 'ev_1')).toMatchObject({ wk: 2, day: 0 }); }
  await page.keyboard.press('Enter');
  await expect.poll(async () => { const e = await row(page, 'ev_1'); return [e.wk, e.day]; }).toEqual([2, 3]);
  await page.click('.cal-undo button');
  await expect.poll(async () => { const e = await row(page, 'ev_1'); return [e.wk, e.day]; }).toEqual([2, 0]);
});

test('half-typed text survives a live change and is saved when the field is left', async ({ page }) => {
  await open(page, { events: [ev()] });
  await page.click('.ev');
  await retype(page, '.pn [data-ek="start"]', '1');
  await poke(page);
  expect((await row(page, 'ev_1')).start).toBe(14);
  await page.keyboard.type('7:15');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await row(page, 'ev_1')).start).toBe(17.25);
  await page.locator('.pn [data-ek="notes"]').click();
  await page.keyboard.type('Vertrag mitnehmen');
  await poke(page);
  await page.click('.pn [data-act="cal-close"]'); // nothing more was typed after the repaint
  await expect.poll(async () => (await row(page, 'ev_1')).notes).toBe('Vertrag mitnehmen');
});

test('Escape in the side pane keeps what was typed', async ({ page }) => {
  await open(page, { events: [ev()] });
  await page.click('.ev');
  await page.locator('.pn [data-ek="notes"]').click();
  await page.keyboard.type('Vertrag');
  await page.keyboard.press('Escape');
  await expect(page.locator('.pn')).toHaveCount(0);
  await expect.poll(async () => (await row(page, 'ev_1')).notes).toBe('Vertrag');
});

test('a started pop-up takes another time and survives the agenda; Enter twice adds one event', async ({ page }) => {
  await open(page, { events: [] });
  await page.click('.page-h [data-dlg="event"]');
  await page.locator('#cp [data-cp="title"]').fill('Langer Titel');
  await page.mouse.click(...(await at(page, '2026-12-25', 10)));
  await expect(page.locator('#cp [data-cp="title"]')).toHaveValue('Langer Titel');
  await expect(page.locator('#cp [data-cp="start"]')).toHaveValue('10:00');
  await page.click('[data-act="cal-view"][data-v="agenda"]');
  await expect(page.locator('#cp [data-cp="title"]')).toHaveValue('Langer Titel');
  await page.locator('#cp [data-cp="title"]').focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(page.locator('#cp')).toHaveCount(0);
  await page.clock.runFor(1000);
  expect(await page.evaluate(async () => (await import('/brain.js')).read('event').map((e) => [e.title, e.day, e.start]))).toEqual([['Langer Titel', 4, 10]]);
});

test('a second change leaves the undo of the first one alone', async ({ page }) => {
  await open(page, { events: [google(), ev({ day: 3 })] });
  await page.click('.ev[data-e$="g1"]'); await page.click('.pn [data-m="30"]'); await page.click('[data-act="cal-approve"]');
  await expect(page.locator('.cal-undo')).toHaveCount(1);
  await page.click('.ev[data-e="ev_1"]'); await page.click('.pn [data-act="ag-done"]');
  await expect(page.locator('.cal-undo')).toHaveCount(2);
  await page.locator('.cal-undo', { hasText: 'Google' }).locator('button').click();
  await page.clock.runFor(8000);
  expect((await row(page, `${GOOGLE}:g1`)).start).toBe(14);
  expect((await row(page, 'ev_1')).done).toBe(true);
});

test('after a restart a card shows the edited time it would really write', async ({ page }) => {
  await open(page, { events: [google()], cards: [proposal('update', {}, { edited_args: { date: '2026-12-24', start: '18:00', duration_min: 60 }, outcome: { state: 'failed', code: 'not_connected', reason: 'raw' } })] });
  await page.click('.ev.wait');
  await expect(page.locator('#right .cc-w').last()).toContainText('18:00');
});

test('a weekly event stays in the other weeks while a change to it waits', async ({ page }) => {
  await open(page, { events: [ev({ id: 'w', rep: true, wk: 0, title: 'Weekly' })],
    cards: [proposal('update', { title: 'Weekly', calendar: 'tandem', weekly: true, from: { date: '2026-12-09', start: '14:00', end: '15:00', minutes: 60 }, to: { date: '2026-12-09', start: '16:00', end: '17:00', minutes: 60 } }, { args: { event_id: 'w', start: '16:00' } })] });
  await expect(page.locator('.ev', { hasText: 'Weekly' })).toHaveCount(1);
});

test('the pane keeps its place on a live change, and a run that starts swallows no click', async ({ page }) => {
  await open(page, { events: [ev()] });
  await page.setViewportSize({ width: 1200, height: 560 });
  await page.click('.ev');
  await page.locator('.pn [data-ek="followup"]').click(); await page.keyboard.type('abc');
  const top = () => page.evaluate(() => document.querySelector('.right-b').scrollTop);
  const before = await top(); expect(before).toBeGreaterThan(0);
  await poke(page);
  expect(await top()).toBe(before);
  const button = await page.locator('.pn [data-act="ag-done"]').boundingBox();
  await page.mouse.move(button.x + 10, button.y + 10); await page.mouse.down();
  await page.evaluate(async () => { await (await import('/brain.js')).request('runs.start', { name: 'n', agent: 'main', note: 'x' }); });
  await page.waitForTimeout(150); await page.mouse.up();
  await expect.poll(async () => (await row(page, 'ev_1')).done).toBe(true);
});

test('a bare meeting link from Google is not shown as something related', async ({ page }) => {
  await open(page, { events: [google({ hopTo: ['https://meet.google.com/a'], hopIn: { url: 'https://meet.google.com/a', l: 'Meet' } })] });
  await page.click('.ev');
  await expect(page.locator('.pn [data-act="hop-in"]')).toBeVisible();
  await expect(page.locator('.pn .hopto')).toHaveCount(0);
});
