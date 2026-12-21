import test from 'node:test';
import assert from 'node:assert/strict';
import { BEATS_DE, BEATS_EN, OPENAI_VOICES, KOKORO_VOICES, OpenAIVoice, ElevenLabsVoice, beatsForLang, buildVoiceCatalog } from '../voice-providers.mjs';
import { createSpeaker, PROVIDERS } from '../speaker.mjs';

test('M32: German and English beats + provider catalog', async () => {
  assert.ok(BEATS_DE.length >= 10);
  assert.ok(BEATS_DE.includes('Einen Moment.'));
  assert.deepEqual(beatsForLang('de-DE'), BEATS_DE);
  assert.deepEqual(beatsForLang('en-US'), BEATS_EN);
  assert.ok(OPENAI_VOICES.length >= 10);
  assert.ok(KOKORO_VOICES.length >= 5);
  assert.ok(PROVIDERS.openai && PROVIDERS.elevenlabs);

  const cat = await buildVoiceCatalog({ config: { speechLang: 'de-DE', tts: 'gemini' }, keys: { gemini: true, openai: true } });
  const ids = cat.providers.map((p) => p.id);
  assert.deepEqual(ids, ['gemini', 'openai', 'fish', 'elevenlabs', 'kokoro']);
  const gem = cat.providers.find((p) => p.id === 'gemini');
  assert.equal(gem.voices.length, 30);
});

test('M32: OpenAIVoice & ElevenLabsVoice stream PCM chunks cleanly', async () => {
  const samplePcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const fakeFetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => samplePcm.buffer.slice(samplePcm.byteOffset, samplePcm.byteOffset + samplePcm.byteLength) });

  const gotOai = [];
  await new Promise((resolve, reject) => {
    const v = new OpenAIVoice({ key: 'sk-test', voice: 'coral', fetchImpl: fakeFetch, onAudio: (b) => gotOai.push(b), onEnd: resolve, onError: reject });
    v.say('Einen Moment.');
    v.end();
  });
  assert.equal(Buffer.concat(gotOai).length, 8);

  const gotEl = [];
  await new Promise((resolve, reject) => {
    const v = new ElevenLabsVoice({ key: 'el-test', fetchImpl: fakeFetch, onAudio: (b) => gotEl.push(b), onEnd: resolve, onError: reject });
    v.say('Hallo Welt.');
    v.end();
  });
  assert.equal(Buffer.concat(gotEl).length, 8);
});

test('M32: speaker switches to German beats when speechLang is de-DE', () => {
  const sp = createSpeaker({ emit: () => {}, bundled: () => null });
  sp.setLanguage('de-DE');
  assert.deepEqual(sp.activeBeats, BEATS_DE);
  sp.setBeatsEnabled(false);
  assert.equal(sp.beatsEnabled, false);
  sp.setBeatsEnabled(true);
  assert.equal(sp.beatsEnabled, true);
});
