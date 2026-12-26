// A Live call as Jarvis runs it: the glue between the Live brain (livebrain.mjs) and the rest of the app. A tap of the
// talk chord opens or hangs up the call (toggle), the helper's mic frames go in (pcm), her voice goes to the overlay's
// player as speech chunks, cutting in stops it at once, captions become bubbles (yours in the listening bubble, hers
// as a reply in the agent stream, the same one Classic uses), and the tool tags show as in Classic. A failure hangs up
// and shows one card offering Classic. Overlay messages (through ui):
//   {kind:'live', state, keys, hint}  connecting | listening | thinking | closed; keys: hang up (listening); hint: the mic is silent.
//                               listening: the call is up and its mic delivers sound (connecting until then)
//   {kind:'live', heard}        what they're saying, so far
//   {kind:'live', turn:true}    she's answering: the listening bubble makes way for her reply
// The helper hears {type:'live_capture', on, builtIn} (through send) to start and stop the call's mic; builtIn: the
// Mac's own one, whatever is picked. It answers through mic() once that mic is open.
import { toolLog } from './safety.mjs';

const ERRORS = {
  key: 'Live mode needs a Gemini key. Add one on the Speaking page in Settings, or switch to Classic.',
  quota: 'Gemini Live is out of quota for now. Switch to Classic to keep talking?',
  network: "I couldn't reach Gemini Live. Check the internet, or switch to Classic.",
  dropped: 'The Live call dropped. Switch to Classic to keep talking?',
  mic: "I can't use the microphone for the Live call. Switch to Classic?",
  mic_permission: "macOS isn't letting me use the microphone for the Live call. Turn on Tandem in the Privacy settings I just opened, or switch to Classic.",
};
export const liveErrorText = (reason) => ERRORS[reason] ?? ERRORS.dropped;
export const SWITCH_TO_CLASSIC = 'Switch to Classic';
export const MIC_TEXT = {
  en: {
    silent: "Your microphone isn't sending any sound. Check that it isn't muted.",
    ask: "The microphone you picked isn't sending any sound. Use the Mac's own one for this call?",
    use: "Use the Mac's microphone", keep: 'Keep mine',
  },
  de: {
    silent: 'Dein Mikrofon liefert keinen Ton. Prüf, ob es stumm geschaltet ist.',
    ask: 'Das gewählte Mikrofon liefert keinen Ton. Für diesen Anruf das Mikrofon des Mac nehmen?',
    use: 'Mikrofon des Mac nehmen', keep: 'Meins behalten',
  },
};
// How long a mic may deliver nothing but zeros before the call acts, in ms: from the helper's report that it opened,
// and from asking for it when that report never comes (it includes answering macOS's permission prompt).
// Measured: AirPods take up to 3.7 s to open and then send zeros for up to 2.4 s more; other mics send sound at once.
export const MIC_WAIT = { opened: 4000, never: 8000 };
// What they say while the call connects waits for it; more than this much is the oldest dropped.
const HOLD_AUDIO_MS = 30000;
// ponytail: how long held draw marks wait for her voice before drawing anyway (a walkthrough step waiting for a click
// gets no voice until after it). A guess: needs a calibration pass on a real call, with a real mic and speakers.
export const DRAW_HOLD_MS = 5000;
// ponytail: cutting in on her locally (story 10). Mic loudness (RMS, fraction of full scale) held this long while her
// reply plays stops it before Gemini's `interrupted` arrives. A guess: needs a real-mic calibration pass by Eric (echo
// cancellation leaves some of her own voice in; too low and she cuts herself off, too high and she talks over him).
export const CUT_IN = { rms: 0.04, holdMs: 150 };
// After a hang-up the wake word waits until her voice sent so far has had time to play, plus this long, so her goodbye
// ("Very good, Jarvis signing off") can't open a new call.
export const WAKE_SETTLE_MS = 1000;
// A hung-up call gets a memory pass only when he said at least this many characters in it.
export const MIN_LEARN_CHARS = 20;

// RMS of a base64 16 kHz s16le mono frame, as a fraction of full scale, and its length in ms.
const frameLevel = (data) => {
  const b = Buffer.from(data, 'base64'), n = b.length >> 1;
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = b.readInt16LE(i * 2) / 32768; sum += v * v; }
  return { rms: n ? Math.sqrt(sum / n) : 0, ms: n / 16 };
};

/**
 * makeBrain(emit): a Live brain for one call (async: the key is looked up first). ask: the app's yes/no card.
 * toClassic: switches the voice mode to Classic. anim(name): a tool's tag, as Classic shows it. hangUpKeys: the keys
 * that hang up, for the listening bubble (a function; '' when there are none). newTurn: each of their turns in the call starts a new request,
 * the way Classic starts one per message (per-turn Allows, freshness and the hold after send_agent). onEnd(messages,
 * why): at hang-up, what was said in the call as conversation messages (brain.mjs transcript's shape: his words, hers,
 * the tools and what they returned), for the memory pass Classic runs when a conversation ends; only when he said
 * enough (MIN_LEARN_CHARS), and never when the app quits. lang: their language, a locale (a function), for what the
 * call says about the mic.
 */
export function createLiveCall({ makeBrain, ui, send, ask, toClassic, anim = () => null, hangUpKeys = () => '', newTurn = () => {}, log = () => {}, inkStarted = () => {}, onEnd = () => {}, onTurn = () => {}, onState = () => {}, lang = () => 'en', holdMs = DRAW_HOLD_MS, cutIn = CUT_IN, micWait = MIC_WAIT, now = Date.now }) {
  let brain = null, call = 0, capturing = false, opening = false;
  let ready = false, pending = []; // ready: the call is up; pending: crops waiting for it
  // The call's mic. sounding: it has delivered sound in this call; early: what they said before the call was up.
  let sounding = false, early = [], earlyMs = 0, mic = null, micTimer = null, micSwitched = false, silent = false, micAsk = null;
  let turn = null; // her reply on screen: { shown, speech }
  let request; // the request their turn started (newTurn's), for the log
  let speechId = null; // the reply audio playing now
  let playEnd = 0, wakeAfter = 0; // when her voice received so far ends playing; no wake opens a call before wakeAfter
  let cutId = null, loudMs = 0; // cutId: the reply he cut in on (its late audio is dropped); loudMs: how long he's been loud
  // draw in the call: its lines are said by her after the tool answers, so its overlay segments are held here (by
  // tool call id) and released when her voice after that answer starts. answered: the answer went out.
  const held = new Map(); // id → { segs: [ui message], answered, timer }
  // The call's words, for the memory pass at hang-up. A caption is the whole turn so far; kept: how much of it is in
  // messages already (a tool call keeps his words up to it, so his turn comes before the tool it led to).
  let messages = [], words = { user: { text: '', kept: 0 }, jarvis: { text: '', kept: 0 } };
  let turnPair = { user: '', assistant: '' };
  const flushTurnPair = () => {
    const user = turnPair.user.trim(), assistant = turnPair.assistant.trim();
    turnPair = { user: '', assistant: '' };
    if (!user && !assistant) return;
    try { Promise.resolve(onTurn({ user, assistant })).catch((err) => console.error('[live] onTurn', err?.message)); } catch (err) { console.error('[live] onTurn', err?.message); }
  };
  const keep = (who) => {
    const w = words[who], t = w.text.slice(w.kept).trim();
    w.kept = w.text.length;
    if (t) messages.push(who === 'user' ? { role: 'user', content: t } : { role: 'assistant', content: [{ type: 'text', text: t }] });
  };
  const keepAll = () => { keep('user'); keep('jarvis'); };
  const turnDone = (who) => { keep(who); words[who] = { text: '', kept: 0 }; };
  const release = (id, voiced) => {
    const h = held.get(id);
    if (!h) return;
    held.delete(id); clearTimeout(h.timer);
    for (const m of h.segs) ui(voiced ? m : { ...m, e: { ...m.e, beats: m.e.beats.map((b) => ({ ...b, voiced: false })) } });
  };
  const flushDraws = () => { for (const id of [...held.keys()]) release(id, false); };
  const holdTimer = (id) => { const h = held.get(id); clearTimeout(h.timer); h.timer = setTimeout(() => release(id, false), holdMs); };

  const state = (s, extra) => { try { onState(s, extra); } catch {} };
  const micText = () => (String(lang()).toLowerCase().startsWith('de') ? MIC_TEXT.de : MIC_TEXT.en);
  const watchMic = (ms) => { clearTimeout(micTimer); micTimer = setTimeout(micSilent, ms); };
  const micSettled = () => { clearTimeout(micTimer); micAsk?.abort(); micAsk = null; }; // also takes the question away
  const capture = (on) => {
    if (capturing === on) return;
    capturing = on;
    send({ type: 'live_capture', on });
    if (on) watchMic(micWait.never);
    else { micSettled(); sounding = false; early = []; earlyMs = 0; }
  };
  const showListening = () => {
    ui({ kind: 'live', state: 'listening', keys: hangUpKeys() });
    state('listening');
  };
  const showWaiting = () => {
    ui({ kind: 'live', state: 'connecting', ...(silent && { hint: micText().silent }) });
    state('connecting', silent ? { step: 'silent' } : undefined);
  };
  // Nothing but zeros so far: some mics open and stay silent (AirPods handing over, a muted headset). The Mac's own one
  // takes over; one they picked is only swapped with their yes. With no other mic left, the call says so and stays open.
  async function micSilent() {
    const me = call;
    if (mic?.fallback && !micSwitched) {
      const t = micText();
      let yes = true;
      if (mic.picked) {
        micAsk = new AbortController();
        yes = (await ask({ placeholder: t.ask, choices: [t.use, t.keep] }, micAsk.signal)) === t.use;
      }
      if (me !== call || !capturing || sounding) return;
      if (yes) {
        micSwitched = true;
        send({ type: 'live_capture', on: true, builtIn: true });
        return watchMic(micWait.never);
      }
    }
    log('live_mic_silent', { mic: mic?.device ?? 'none', switched: micSwitched });
    silent = true;
    if (!ready || brain.state === 'listening') showWaiting(); // else once she's done
  }
  const startTurn = () => {
    if (turn) return;
    turn = { shown: '', speech: speechId };
    ui({ kind: 'live', turn: true });
    ui({ kind: 'agent', e: { type: 'start' } });
  };
  const endTurn = () => {
    if (!turn) return;
    ui({ kind: 'agent', e: { type: 'done', speech: turn.speech ?? undefined } });
    turn = null;
  };
  const closed = () => {
    flushTurnPair();
    flushDraws();
    ready = false; pending = [];
    capture(false);
    ui({ kind: 'speech', stop: true });
    endTurn();
    speechId = null;
    ui({ kind: 'live', state: 'closed' });
    state('idle');
  };

  function onEvent(me, e) {
    if (me !== call) return; // a call already hung up
    switch (e.type) {
      case 'turn':
        stats.turns++;
        request = newTurn();
        return;
      case 'state':
        if (e.state === 'closed') return; // closed() runs once, from hangUp or the error
        if (e.state === 'connecting') return; // shown since the tap
        const opened = !ready;
        if (opened) {
          ready = true; stats.connectMs = now() - openedAt;
          for (const [d, m] of pending.splice(0)) brain?.pushImage(d, m);
          for (const [data] of early.splice(0)) brain?.pushAudio(data);
        }
        if (e.state === 'listening') { flushDraws(); if (turn && !speechId) endTurn(); if (sounding) showListening(); else if (!opened) showWaiting(); return; }
        if (e.state !== 'speaking') ui({ kind: 'live', state: e.state });
        state(e.state);
        return;
      case 'audio':
        stats.voice++;
        if (e.id === cutId) return;
        for (const [id, h] of [...held]) if (h.answered) release(id, true);
        speechId = e.id;
        playEnd = Math.max(playEnd, now()) + (Buffer.byteLength(e.pcm ?? '', 'base64') / 2 / (e.rate || 24000)) * 1000;
        if (turn) turn.speech ??= e.id;
        ui({ kind: 'speech', id: e.id, rate: e.rate, pcm: e.pcm });
        return;
      case 'audioEnd':
        flushDraws();
        ui({ kind: 'speech', id: e.id, end: true });
        if (speechId === e.id) speechId = null;
        return;
      case 'interrupted':
        turnDone('jarvis'); // her half-said reply
        flushDraws();
        ui({ kind: 'speech', stop: true });
        speechId = null;
        endTurn();
        return;
      case 'caption':
        words[e.who === 'user' ? 'user' : 'jarvis'].text = e.text;
        if (e.who === 'user') turnPair.user = e.text;
        else turnPair.assistant = e.text;
        if (e.done) turnDone(e.who === 'user' ? 'user' : 'jarvis');
        if (e.who === 'user') stats.heard = Math.max(stats.heard, e.text.length);
        if (e.who === 'user') { if (!e.done) ui({ kind: 'live', heard: e.text }); return; }
        startTurn();
        if (e.text.length > turn.shown.length && e.text.startsWith(turn.shown)) {
          ui({ kind: 'agent', e: { type: 'text', text: e.text.slice(turn.shown.length) } });
          turn.shown = e.text;
        }
        if (e.done) { endTurn(); flushTurnPair(); }
        return;
      case 'tool':
        log('tool', toolLog({ turn: request, id: e.id, name: e.name, args: e.args }));
        keepAll();
        messages.push({ role: 'assistant', content: [{ type: 'tool_call', name: e.name, args: e.args }] });
        startTurn();
        state('executing', { tool: e.name });
        ui({ kind: 'agent', e: { type: 'tool', id: e.id, anim: anim(e.name) } });
        return;
      case 'toolEnd':
        messages.push({ role: 'tool', content: [{ content: String(e.output ?? ''), isError: !e.ok }] });
        // Cancelled or failed: what it held never draws (a cancelled drawing is taken off the overlay).
        if (held.has(e.id)) { if (e.ok) { held.get(e.id).answered = true; holdTimer(e.id); } else { clearTimeout(held.get(e.id).timer); held.delete(e.id); } }
        ui({ kind: 'agent', e: { type: 'tool_end', id: e.id, isError: !e.ok } });
        return;
      case 'error':
        fail(e.reason, e.message);
    }
  }

  // A call still being made: dropped before it opens (whatever it makes is stopped), and its crops with it.
  const dropOpening = () => { opening = false; call++; pending = []; capture(false); ui({ kind: 'live', state: 'closed' }); state('idle'); };

  // What each call heard, for the log (no words, only counts and levels): mic seconds and level, Gemini's turns,
  // how many characters it transcribed from him, and how many chunks of her voice came back. The start, in ms from the
  // tap: the call up, the mic's first frame, its first sound; micOpenMs: what opening the mic took the helper.
  const newStats = () => ({ ms: 0, sq: 0, peak: 0, turns: 0, heard: 0, voice: 0, connectMs: null, frameMs: null, soundMs: null });
  let stats = newStats(), openedAt = 0;
  const callStats = () => ({ micSecs: +(stats.ms / 1000).toFixed(1), micRms: +(stats.ms ? Math.sqrt(stats.sq / stats.ms) : 0).toFixed(4),
    micPeak: +stats.peak.toFixed(4), turns: stats.turns, heardChars: stats.heard, voiceChunks: stats.voice,
    connectMs: stats.connectMs, frameMs: stats.frameMs, soundMs: stats.soundMs, mic: mic?.device ?? 'none', micOpenMs: mic?.ms ?? null, micSwitched });

  function hangUp(why = 'tap') {
    if (opening) { dropOpening(); return true; }
    if (!brain) return false;
    const b = brain;
    brain = null; call++;
    b.stop();
    wakeAfter = Math.max(now(), playEnd) + WAKE_SETTLE_MS;
    closed();
    log('live_end', { why, ...callStats() });
    keepAll();
    const said = messages; messages = [];
    // Quitting cuts a pass off at exit (maybe after forgetting a fact, before adding its replacement); a call where he
    // said under ~20 characters ("Hey", "Stop") has nothing to learn.
    const heard = said.filter((m) => m.role === 'user').reduce((n, m) => n + m.content.length, 0);
    if (why !== 'quit' && heard >= MIN_LEARN_CHARS) {
      try { Promise.resolve(onEnd(said, why)).catch((err) => console.error('[live] memory pass', err?.message)); } catch (err) { console.error('[live] memory pass', err?.message); }
    }
    return true;
  }

  async function fail(reason, message) {
    if (brain || opening) { hangUp(reason); log('live_error', { reason, message: String(message ?? '').slice(0, 200) }); }
    const yes = await ask({ placeholder: liveErrorText(reason), choices: [SWITCH_TO_CLASSIC, 'Not now'] });
    if (yes) toClassic();
  }

  return {
    get session() { return brain && ready ? call : null; },
    get open() { return !!brain || opening; },
    /** Whether a wake word may open a call now: none is open, and her last voice has had time to play out. */
    wakeOk() { return !brain && !opening && now() >= wakeAfter; },
    /** Opens the call, or hangs up the open one. */
    async toggle() {
      if (brain) return hangUp('tap');
      if (opening) return hangUp('tap');
      const me = ++call;
      opening = true;
      stats = newStats(); openedAt = now(); mic = null; micSwitched = silent = false;
      showWaiting();
      capture(true); // now, not once the call is up: a Bluetooth mic takes seconds to open, and they start talking at once
      let b;
      try { b = await makeBrain((e) => onEvent(me, e)); } catch (err) {
        if (me !== call) return;
        dropOpening();
        return fail('network', err?.message);
      }
      if (me !== call) return b.stop(); // hung up (a mode switch, sleep) while it was being made
      opening = false;
      brain = b;
      messages = []; words = { user: { text: '', kept: 0 }, jarvis: { text: '', kept: 0 } };
      log('live_start', {});
      await b.start();
    },
    hangUp,
    /** A problem outside the call itself (the helper's mic): hang up and show the card. */
    fail,
    pcm(data) {
      if (!capturing) return;
      const { rms, ms } = frameLevel(data);
      stats.frameMs ??= now() - openedAt;
      if (rms > 0 && !sounding) {
        sounding = true; micSettled();
        stats.soundMs = now() - openedAt;
        if (ready && brain.state === 'listening') showListening();
      }
      if (ready) brain.pushAudio(data);
      else if (sounding) {
        early.push([data, ms]); earlyMs += ms;
        while (earlyMs > HOLD_AUDIO_MS) earlyMs -= early.shift()[1];
      }
      stats.ms += ms; stats.sq += rms * rms * ms; stats.peak = Math.max(stats.peak, rms);
      if (!speechId) { loudMs = 0; return; }
      loudMs = rms >= cutIn.rms ? loudMs + ms : 0;
      if (loudMs < cutIn.holdMs) return;
      // He's talking over her: stop her now; Gemini's `interrupted` follows and ends the turn.
      loudMs = 0; cutId = speechId; speechId = null;
      ui({ kind: 'speech', stop: true });
    },
    /** The helper opened the call's mic: { device, picked (they chose it), fallback (the Mac's own one is another), ms }. */
    mic(info) { if (capturing) { mic = info; if (!sounding) watchMic(micWait.opened); } },
    pushImage(data, mimeType) { brain?.pushImage(data, mimeType); },
    /** A crop for the call: straight in when it is up, held until it is listening while it connects, and it opens a call when there is none. */
    async look(data, mimeType) {
      pending.push([data, mimeType]);
      if (!brain && !opening) await this.toggle();
      if (brain && ready) for (const [d, m] of pending.splice(0)) brain.pushImage(d, m);
    },
    /** draw's speak() while the call is open: the line is said by her after the tool answers ('later'). */
    say: () => (brain ? 'later' : false),
    /**
     * draw's overlay messages while the call is open: a segment is held until her voice for it (true: held). The tool
     * is told it started, so it answers and she can say the lines.
     */
    holdDraw(m) {
      if (!brain || m?.kind !== 'agent' || m.e?.type !== 'draw') return false;
      const { id, seg } = m.e;
      if (!held.has(id)) held.set(id, { segs: [], answered: false, timer: null });
      held.get(id).segs.push(m);
      holdTimer(id);
      setImmediate(() => inkStarted(id, seg)); // after draw starts waiting for it
      return true;
    },
    /** Busy: a call is open and something is going on in it (she's talking or thinking, or a tool runs). */
    busy: () => !!brain && !brain.quiet(),
    /** A background agent's news for the open call; false when there's no call to take it. */
    news(text) { if (!brain) return false; brain.news(text); return true; },
  };
}

/**
 * Holding the highlight keys (⌃⌘) in Live (the voice helper's live_open): open the call right away, so she listens
 * while the circle is drawn. quiet runs first, to stop a Classic reply. An open call is left as it is (a hold never
 * hangs up). True: a call was opened.
 */
export async function openForHighlight(call, { quiet = () => {} } = {}) {
  if (call.open) { heldOpen.delete(call); return false; }
  heldOpen.add(call);
  quiet();
  await call.toggle();
  return true;
}

// The calls the latest highlight hold opened (openForHighlight), so a shortcut caught later hangs up only those.
const heldOpen = new WeakSet();

/**
 * The highlight hold was a shortcut after all (a slow ⌃⌘Q, a ⌃⌘-click; the voice helper's live_cancel): hang up the
 * call that hold opened, even while it's still connecting. A call that was already open is left alone. True: hung up.
 */
export function cancelHighlightOpen(call) {
  if (!heldOpen.has(call)) return false;
  heldOpen.delete(call);
  return call.hangUp('shortcut');
}

/**
 * A circle drawn with the highlight keys in a call (the voice helper's live_look): the circled shot goes in as a look, the
 * same as ⌃⌥A's crop, so it opens a call when there is none. prepare/read/remove: the file steps (sidekick passes
 * fitImage and node:fs); the file is the helper's temp shot and is removed either way. quiet: run before a call opens,
 * to stop a Classic reply still streaming or speaking. False: no area to look at.
 */
export async function lookAtArea(call, area, { prepare = async () => {}, read, remove = () => {}, quiet = () => {} }) {
  const file = area?.file;
  if (typeof file !== 'string' || !file) return false;
  try {
    if (!call.open) quiet(); // opening a call: stop a Classic reply first, the same as a tap of the talk chord
    await prepare(file);
    await call.look(await read(file), 'image/png');
    return true;
  } finally { remove(file); }
}

/** The workspace's stop button: hang up the call, else stop listening (Classic), else stop the running request. */
export function stopVoice(liveCall, { listening, talkToggle, stop }) {
  if (liveCall.hangUp('tap')) return;
  if (listening) talkToggle(); else stop();
}
