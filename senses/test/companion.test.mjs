// M43 companion sidecar tests: POST /voice/announce (real HTTP), hands step forwarding without typed text,
// and wake-word Bluetooth mic fallback reporting. Run: npm test
import assert from 'node:assert/strict';
import { announceVoice, wakeMicInfo } from '../companion.mjs';
import { parseHandsLine } from '../tools.mjs';
import { buildVoiceCatalog } from '../voice-providers.mjs';
import { HttpError, startServer } from '../server.mjs';

// 1. announceVoice: Live call takes precedence, else classic TTS if reading aloud is on, else silent.
{
  const news = [], spoken = [];
  const speech = { start: () => ({ say: (t) => spoken.push(t), end: () => spoken.push('<end>') }) };

  // Live call open -> liveCall.news()
  const rLive = announceVoice('Ich mache das kurz.', {
    liveCall: { open: true, news: (t) => { news.push(t); return true; } },
    voiceOn: () => true,
    speech,
  });
  assert.deepEqual(rLive, { ok: true, via: 'live', text: 'Ich mache das kurz.' });
  assert.deepEqual(news, ['Ich mache das kurz.']);
  assert.deepEqual(spoken, []);

  // Classic voice on -> speech.start().say()
  const rTts = announceVoice('Soll ich auf Senden klicken?', {
    liveCall: { open: false, news: () => false },
    voiceOn: () => true,
    speech,
  });
  assert.deepEqual(rTts, { ok: true, via: 'tts', text: 'Soll ich auf Senden klicken?' });
  assert.deepEqual(spoken, ['Soll ich auf Senden klicken?', '<end>']);

  // Voice off -> silent no-op
  const rSilent = announceVoice('Fertig.', {
    liveCall: { open: false, news: () => false },
    voiceOn: () => false,
    speech,
  });
  assert.deepEqual(rSilent, { ok: true, via: 'silent', text: 'Fertig.' });
  assert.equal(spoken.length, 2);

  // Empty text rejected
  assert.equal(announceVoice('   ', { liveCall: { open: true, news: () => true } }).ok, false);
}

// 2. Real HTTP route contract for POST /voice/announce via startServer.
{
  const TOKEN = 'cd'.repeat(32);
  const said = [];
  let liveOpen = false;
  let repliesVoice = true;
  const { server, port } = await startServer({
    token: TOKEN, port: 0, log: () => {},
    routes: {
      'POST /voice/announce': async (_req, { body }) => {
        const res = announceVoice(body?.text, {
          liveCall: { open: liveOpen, news: (t) => { said.push(['live', t]); return true; } },
          voiceOn: () => repliesVoice,
          speech: { start: () => ({ say: (t) => said.push(['tts', t]), end: () => {} }) },
        });
        if (!res.ok) throw new HttpError(400, 'voice', 'Announcement text is required');
        return res;
      },
    },
  });
  try {
    const post = (body, token = TOKEN) => fetch(`http://127.0.0.1:${port}/voice/announce`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    assert.equal((await post({ text: 'Hallo' }, 'wrong')).status, 401);
    assert.equal((await post({ text: '' })).status, 400);

    let r = await post({ text: 'Ich mache das kurz.' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).via, 'tts');

    liveOpen = true;
    r = await post({ text: 'Fertig.' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).via, 'live');

    liveOpen = false;
    repliesVoice = false;
    r = await post({ text: 'Ich habe angehalten.' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).via, 'silent');

    assert.deepEqual(said, [['tts', 'Ich mache das kurz.'], ['live', 'Fertig.']]);
  } finally {
    server.close();
  }
}

// 3. parseHandsLine forwards action, label, step and total — NEVER typed text.
{
  const st = { total: null };
  assert.equal(parseHandsLine('@' + JSON.stringify({ ev: 'start', steps: 5 }), st), null);
  assert.equal(st.total, 5);

  const click = parseHandsLine('@' + JSON.stringify({ ev: 'step', i: 1, do: 'click_text', label: 'Neue E-Mail', bounds: [10, 20, 100, 30] }), st);
  assert.deepEqual(click, {
    kind: 'hands',
    step: { bounds: [10, 20, 100, 30], action: 'click_text', label: 'Neue E-Mail', step: 2, total: 5 },
  });

  const secret = 'streng geheim 1234';
  const typed = parseHandsLine('@' + JSON.stringify({ ev: 'step', i: 2, do: 'type', label: secret, text: secret, bounds: [30, 40, 200, 28] }), st);
  assert.deepEqual(typed, {
    kind: 'hands',
    step: { bounds: [30, 40, 200, 28], action: 'type', label: '', step: 3, total: 5 },
  });
  assert.ok(!JSON.stringify(typed).includes(secret));

  const filled = parseHandsLine('@' + JSON.stringify({ ev: 'step', i: 3, do: 'fill', label: 'Betreff', text: secret, bounds: [30, 80, 200, 28] }), st);
  assert.deepEqual(filled, {
    kind: 'hands',
    step: { bounds: [30, 80, 200, 28], action: 'fill', label: 'Betreff', step: 4, total: 5 },
  });
  assert.ok(!JSON.stringify(filled).includes(secret));
}

// 4. wakeMicInfo & buildVoiceCatalog Bluetooth fallback transparency.
{
  const list = [
    { id: 'BuiltInMic', name: 'MacBook Pro Microphone' },
    { id: 'AirPods-BT', name: 'AirPods Pro' },
  ];
  const bt = wakeMicInfo({ list, auto: 'BuiltInMic', defaultId: 'AirPods-BT' }, { wakeWord: true, mic: '' });
  assert.equal(bt.bluetoothFallback, true);
  assert.equal(bt.defaultName, 'AirPods Pro');
  assert.equal(bt.autoName, 'MacBook Pro Microphone');

  // If the user explicitly picked a mic, no fallback notice is active.
  const picked = wakeMicInfo({ list, auto: 'BuiltInMic', defaultId: 'AirPods-BT' }, { wakeWord: true, mic: 'AirPods-BT' });
  assert.equal(picked.bluetoothFallback, false);
  assert.equal(picked.chosenName, 'AirPods Pro');

  // Built into GET /voice/catalog output.
  const cat = await buildVoiceCatalog({ config: { speechLang: 'de-DE', tts: 'gemini', wakeWord: true }, keys: { gemini: true }, wakeMic: bt });
  assert.equal(cat.wakeMic.bluetoothFallback, true);
  assert.equal(cat.wakeMic.autoName, 'MacBook Pro Microphone');
}

console.log('companion tests: ok');
