import { createRequire } from 'module';
import { mkdirSync } from 'fs';
const SHOTS = new URL('./shots/', import.meta.url).pathname; mkdirSync(SHOTS, { recursive: true });
const require = createRequire('/Users/benediktthomas/.npm/_npx/9833c18b2d85bc59/node_modules/');
const { chromium } = require('playwright');
const OUT = SHOTS;
const BASE = 'file:///Users/benediktthomas/orca/projects/Steve/design/jarvis-app.html';
const browser = await chromium.launch({ executablePath: '/Users/benediktthomas/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' });
const ctx = await browser.newContext({ viewport: { width: 1512, height: 920 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.setDefaultTimeout(4000);
const errs = [];
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
const shots = process.argv.slice(2);
for (const q of shots) {
  await page.goto(BASE + '?' + q);
  await page.waitForTimeout(900);
  await page.screenshot({ path: OUT + q.replace(/[^a-z0-9]+/gi, '_') + '.png' });
}
// interaction smoke test
await page.goto(BASE + '?page=home');
await page.waitForTimeout(400);
const steps = [
  ['click sidebar inbox', () => page.click('.si[data-go="inbox"][data-src="all"]')],
  ['select thread t3', async () => { await page.click('[data-act="ib-tab"][data-v="reply"]'); await page.click('.th[data-t="t3"]'); }],
  ['approve calendar', () => page.click('[data-act="ib-cal"]')],
  ['confirm', () => page.click('[data-act="dlg-ok"]')],
  ['select t1', () => page.click('[data-act="ib-tab"][data-v="priority"]')],
  ['send', async () => { await page.click('.th[data-t="t1"]'); await page.fill('textarea[data-in="draft"]', 'Hallo Markus, 36 € bis 31.03. Gruß'); await page.click('[data-act="ib-send"]'); await page.waitForTimeout(900); }],
  ['calendar open event', async () => { await page.click('.rail .ib[data-go="calendar"]'); await page.click('.ev[data-e="e7"]'); }],
  ['shift +30 with attendees', async () => { await page.click('[data-act="cal-shift"][data-m="30"]'); await page.click('[data-act="dlg-ok"]'); }],
  ['next free', async () => { await page.click('[data-act="cal-shift"][data-m="free"]'); await page.click('[data-act="dlg-ok"]'); }],
  ['add event dialog', async () => { await page.click('.page-h [data-dlg="event"]'); await page.fill('#dlg [data-k="title"]', 'Test'); await page.click('[data-act="dlg-ok"]'); }],
  ['fitness', () => page.click('.rail .ib[data-go="fitness"]')],
  ['fitness select', () => page.click('.day[data-w="w2"]')],
  ['fitness done toggle', () => page.click('.chk[data-w="w4"]')],
  ['workout dialog run', async () => { await page.click('.page-h [data-dlg="workout"]'); await page.click('#dlg [data-type="seg"] button[data-v="run"]'); await page.fill('#dlg [data-k="km"]', '10'); await page.click('[data-act="dlg-ok"]'); }],
  ['nutrition', async () => { await page.click('[data-act="fit-tab"][data-v="nutrition"]'); await page.fill('[data-f="age"]', '30'); await page.selectOption('[data-f="goal"]', 'bulk'); }],
  ['meal dialog', async () => { await page.click('.page-h [data-dlg="meal"]'); await page.fill('#dlg [data-k="text"]', '250g Hähnchen, 120g Reis'); await page.click('[data-act="dlg-ok"]'); }],
  ['plans', () => page.click('[data-act="fit-tab"][data-v="plans"]')],
  ['health', async () => { await page.click('.si[data-go="health"]'); await page.click('[data-act="h-water"][data-v="1"]'); await page.click('[data-act="h-mode"][data-v="0"]'); }],
  ['weight dialog', async () => { await page.click('.page-h [data-dlg="weight"]'); await page.click('[data-act="dlg-ok"]'); }],
  ['finance file', async () => { await page.click('.si[data-go="finance"]'); await page.click('[data-act="fn-file"][data-i="i1"]'); await page.waitForTimeout(800); }],
  ['finance tabs', async () => { await page.click('[data-act="fn-tab"][data-v="subs"]'); await page.click('[data-act="fn-tab"][data-v="month"]'); }],
  ['projects', async () => { await page.click('.si[data-nav="projects"]'); await page.click('.tn[data-file="_context/satzung.md"]'); await page.click('.blk[data-i="2"]'); await page.keyboard.type(' (test)'); await page.keyboard.press('Escape'); }],
  ['projects graph + switch', async () => { await page.click('[data-act="p-view"][data-v="graph"]'); await page.click('.si[data-act="proj"][data-p="fin"]'); }],
  ['new note skill', async () => { await page.click('.page-h [data-dlg="note"]'); await page.click('#dlg [data-type="seg"] button[data-v="skill"]'); await page.fill('#dlg [data-k="n"]', 'mahnung'); await page.click('[data-act="dlg-ok"]'); }],
  ['automations', async () => { await page.click('.si[data-go="automations"]'); await page.click('[data-act="sugg-ok"][data-s="s1"]'); await page.waitForTimeout(500); await page.click('[data-act="auto-run"]'); }],
  ['apps connect', async () => { await page.click('.si[data-go="apps"]'); await page.click('.page-h [data-dlg="connect"]'); await page.click('[data-act="conn-pick"][data-a="telegram"]'); await page.click('[data-act="dlg-ok"]'); await page.waitForTimeout(3400); }],
  ['chat', async () => { await page.click('.si[data-go="chat"][data-agent="jarvis"]'); await page.fill('#ask-in', '@Fitness Coach plan Saturday'); await page.press('#ask-in', 'Enter'); await page.waitForTimeout(1500); }],
  ['new agent', async () => { await page.click('.page-h [data-dlg="agent"]'); await page.fill('#dlg [data-k="name"]', 'Inbox Butler'); await page.click('[data-act="dlg-ok"]'); }],
  ['settings tabs', async () => { await page.click('.side-f .ib[data-go="settings"]'); for (const t of ['profile', 'appearance', 'sources', 'chat', 'orb', 'notifications', 'tools', 'safety', 'devices']) await page.click(`[data-act="set-tab"][data-v="${t}"]`); }],
  ['theme light', async () => { await page.click('[data-act="set-tab"][data-v="appearance"]'); await page.click('[data-act="set-theme"][data-v="light"]'); await page.click('[data-act="set-theme"][data-v="dark"]'); }],
  ['palette', async () => { await page.keyboard.press('Meta+k'); await page.keyboard.type('fit'); await page.keyboard.press('Enter'); }],
  ['notif', async () => { await page.screenshot({ path: SHOTS + 'before_notif.png' }); await page.click('[data-act="notif"]'); await page.click('[data-act="notif-demo"]'); }],
  ['toggle sidebar + right', async () => { await page.click('.rail-logo'); await page.click('.rail-logo'); await page.click('.top [data-act="toggle-right"]'); await page.click('.top [data-act="toggle-right"]'); }],
  ['close window', async () => { await page.click('.lights .r'); await page.mouse.move(700, 400); await page.waitForTimeout(800); }],
  ['reopen', async () => { await page.mouse.dblclick(...await page.evaluate(() => { const r = document.getElementById('orb').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })); await page.waitForTimeout(800); }],
];
for (const [n, f] of steps) {
  const before = errs.length; try { await f(); await page.waitForTimeout(250); } catch (e) { errs.push(`STEP ${n}: ${e.message.split('\n')[0]}`); } console.log((errs.length > before ? 'FAIL ' : 'ok   ') + n);
}
console.log(errs.length ? errs.join('\n') : 'NO ERRORS');
await browser.close();
