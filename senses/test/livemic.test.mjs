// The Live call's mic (livecall.mjs): it opens while the call is still connecting and the first words wait for the
// call, "listening" shows only once sound arrives, and a mic that delivers nothing but zeros is noticed: the built-in
// one takes over (asked first when they picked the mic), or the call says it hears nothing. Run: npm test
import assert from 'node:assert/strict';
import { createLiveBrain } from '../livebrain.mjs';
import { createLiveCall, MIC_TEXT, MIC_WAIT } from '../livecall.mjs';

const VOICE = 'AQACAA=='; // two samples, neither zero
const WORD = (n) => Buffer.from([n, 1, n, 1]).toString('base64');
const SILENCE = Buffer.alloc(640).toString('base64');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await pause(5); }
};

// A call whose connection opens when up() is called. micWait: short waits, so the tests don't take seconds.
const setup = ({ answer = null, lang, micWait = { opened: 40, never: 5000 } } = {}) => {
  let up;
  const gate = new Promise((r) => { up = r; });
  const sockets = [], uis = [], sends = [], asks = [], states = [], logs = [];
  const connect = async (params) => {
    await gate;
    const s = { sent: [], sendRealtimeInput: (m) => s.sent.push(m), sendToolResponse() {}, close() {}, server: (m) => params.callbacks.onmessage(m) };
    sockets.push(s);
    return s;
  };
  const call = createLiveCall({
    makeBrain: async (emit) => createLiveBrain({ emit, connect, key: 'k', tools: [], system: () => 'x' }),
    ui: (m) => uis.push(m), send: (m) => sends.push(m), toClassic: () => {}, log: (name, data) => logs.push([name, data]),
    ask: async (opts) => { asks.push(opts); return answer; }, onState: (state, extra) => states.push([state, extra?.step]), lang, micWait,
  });
  return {
    call, sockets, uis, sends, asks, states, logs, up,
    captures: () => sends.filter((m) => m.type === 'live_capture'),
    audio: () => sockets.at(-1).sent.filter((m) => m.audio).map((m) => m.audio.data),
    shown: () => uis.filter((m) => m.kind === 'live' && m.state).map((m) => m.state),
    open: async () => { const t = call.toggle(); up(); await t; },
  };
};

{ // The mic opens with the call, not after it, and what they said while it connected goes in first, in order.
  const s = setup();
  const opening = s.call.toggle();
  assert.deepEqual(s.captures(), [{ type: 'live_capture', on: true }], 'the mic opens at once');
  await pause(10);
  assert.equal(s.sockets.length, 0, 'still connecting');
  s.call.pcm(SILENCE); s.call.pcm(WORD(1)); s.call.pcm(WORD(2));
  s.up(); await opening;
  s.call.pcm(WORD(3));
  assert.deepEqual(s.audio(), [WORD(1), WORD(2), WORD(3)], 'nothing said is lost; the silence before it is left out');
  assert.equal(s.captures().length, 1, 'the mic is started once');
  s.call.hangUp();
}

{ // "Listening" means sound arrives: until then the call says it's connecting, in the overlay and in the window.
  const s = setup();
  await s.open();
  s.call.pcm(SILENCE);
  assert.deepEqual(s.shown(), ['connecting'], 'connected, but nothing heard yet');
  assert.deepEqual(s.states, [['connecting', undefined]]);
  s.call.pcm(VOICE);
  assert.deepEqual(s.shown(), ['connecting', 'listening']);
  assert.deepEqual(s.states.at(-1), ['listening', undefined]);
  s.call.pcm(SILENCE); s.call.pcm(VOICE);
  assert.deepEqual(s.shown(), ['connecting', 'listening'], 'said once');
  s.call.hangUp();
}

{ // Sound before the call is up: listening shows only once it is.
  const s = setup();
  const opening = s.call.toggle();
  s.call.pcm(VOICE);
  assert.deepEqual(s.shown(), ['connecting']);
  s.up(); await opening;
  assert.deepEqual(s.shown(), ['connecting', 'listening']);
  s.call.hangUp();
}

{ // She answers something else (a crop) while the mic is still silent: afterwards the call waits for sound again.
  const s = setup();
  await s.open();
  s.sockets[0].server({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] } } });
  assert.equal(s.states.at(-1)[0], 'speaking');
  s.call.mic({ device: 'built-in', picked: false, fallback: false, ms: 1 });
  await until(() => s.logs.some(([n]) => n === 'live_mic_silent'));
  assert.equal(s.states.at(-1)[0], 'speaking', 'not over her answer');
  s.sockets[0].server({ serverContent: { turnComplete: true } });
  assert.deepEqual(s.states.at(-1), ['connecting', 'silent']);
  s.call.hangUp();
}

{ // An automatic mic that stays silent: the built-in one takes over without a question. Silent too: the call says so
  // and stays open, and the first sound clears it.
  const s = setup();
  await s.open();
  s.call.mic({ device: 'bluetooth', picked: false, fallback: true, ms: 300 });
  s.call.pcm(SILENCE);
  await until(() => s.captures().length === 2);
  assert.deepEqual(s.captures()[1], { type: 'live_capture', on: true, builtIn: true });
  assert.equal(s.asks.length, 0);
  s.call.mic({ device: 'built-in', picked: false, fallback: false, ms: 90 });
  await until(() => s.states.at(-1)[1] === 'silent');
  assert.equal(s.uis.at(-1).hint, MIC_TEXT.en.silent);
  assert.equal(s.call.open, true, 'the call goes on');
  await pause(80);
  assert.equal(s.captures().length, 2, 'no further switching');
  s.call.pcm(VOICE);
  assert.equal(s.shown().at(-1), 'listening');
  s.call.hangUp();
  const end = s.logs.find(([n]) => n === 'live_end')[1];
  assert.equal(end.mic, 'built-in');
  assert.equal(end.micSwitched, true);
}

{ // A mic they picked is never swapped behind their back: yes switches for this call, no leaves it and says it's silent.
  for (const yes of [true, false]) {
    const s = setup({ answer: yes ? MIC_TEXT.de.use : MIC_TEXT.de.keep, lang: () => 'de-DE' });
    await s.open();
    s.call.mic({ device: 'usb', picked: true, fallback: true, ms: 100 });
    await until(() => s.asks.length === 1);
    assert.deepEqual(s.asks[0], { placeholder: MIC_TEXT.de.ask, choices: [MIC_TEXT.de.use, MIC_TEXT.de.keep] });
    await pause(10);
    assert.equal(s.captures().length, yes ? 2 : 1);
    if (!yes) assert.equal(s.uis.at(-1).hint, MIC_TEXT.de.silent);
    s.call.hangUp();
  }
}

{ // The answer comes after they hung up, or after sound arrived: nothing is switched.
  for (const late of ['hangup', 'sound']) {
    const s = setup();
    let answer, signal;
    const call = createLiveCall({
      makeBrain: async (emit) => createLiveBrain({ emit, connect: async () => ({ sendRealtimeInput() {}, close() {} }), key: 'k', tools: [], system: () => 'x' }),
      ui: () => {}, send: (m) => s.sends.push(m), toClassic: () => {}, ask: (_, s2) => new Promise((r) => { answer = r; signal = s2; }), micWait: { opened: 20, never: 5000 },
    });
    await call.toggle();
    call.mic({ device: 'usb', picked: true, fallback: true, ms: 1 });
    await until(() => answer);
    if (late === 'hangup') call.hangUp(); else call.pcm(VOICE);
    assert.equal(signal.aborted, true, 'the question goes away');
    const n = s.captures().length;
    answer(MIC_TEXT.en.use);
    await pause(10);
    assert.equal(s.captures().length, n, late);
    call.hangUp();
  }
}

{ // Sound in time: no switch, no question, and later silence (they just aren't talking) changes nothing.
  const s = setup();
  await s.open();
  s.call.mic({ device: 'bluetooth', picked: false, fallback: true, ms: 100 });
  s.call.pcm(VOICE);
  s.call.pcm(SILENCE);
  await pause(80);
  assert.equal(s.captures().length, 1);
  assert.equal(s.shown().at(-1), 'listening');
  s.call.hangUp();
}

{ // The helper never reports the mic open: the call says it hears nothing rather than waiting for ever.
  const s = setup({ micWait: { opened: 5000, never: 30 } });
  await s.open();
  await until(() => s.states.at(-1)[1] === 'silent');
  assert.equal(s.captures().length, 1);
  s.call.hangUp();
}

{ // Hung up while it connects: the mic closes, the window hears about it, and what was said stays out of the next call.
  const s = setup();
  const opening = s.call.toggle();
  s.call.pcm(WORD(1));
  s.call.hangUp();
  assert.deepEqual(s.captures().at(-1), { type: 'live_capture', on: false });
  assert.equal(s.states.at(-1)[0], 'idle');
  s.call.pcm(WORD(2)); // a frame still on its way
  s.up(); await opening;
  await s.call.toggle();
  s.call.pcm(WORD(3));
  assert.deepEqual(s.audio(), [WORD(3)]);
  assert.deepEqual(s.captures().at(-1), { type: 'live_capture', on: true });
  s.call.hangUp();
}

{ // The mic fails while it connects: the call ends with its card, as it does later on.
  const s = setup();
  const opening = s.call.toggle();
  await s.call.fail('mic', 'failed');
  assert.equal(s.call.open, false);
  assert.equal(s.asks.length, 1);
  assert.deepEqual(s.captures().at(-1), { type: 'live_capture', on: false });
  s.up(); await opening;
}

{ // The log says how long each step took (milliseconds from the tap), so a slow start can be placed.
  const s = setup();
  await s.open();
  s.call.mic({ device: 'bluetooth', picked: false, fallback: true, ms: 321 });
  s.call.pcm(SILENCE); s.call.pcm(VOICE);
  s.call.hangUp();
  const end = s.logs.find(([n]) => n === 'live_end')[1];
  for (const k of ['connectMs', 'frameMs', 'soundMs']) assert.equal(typeof end[k], 'number', k);
  assert.equal(end.micOpenMs, 321);
  assert.equal(end.mic, 'bluetooth');
  assert.equal(end.micSwitched, false);
}

assert.ok(MIC_WAIT.opened >= 1.5 * 2402, 'AirPods sent zeros for 2402 ms after opening: that is not a silent mic');

console.log('livemic tests passed');
