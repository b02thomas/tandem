// One voice per service, whatever Tandem looks like. The characters are gone; what they sounded like stays, and a saved
// setup keeps the voice it had. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GEMINI_VOICES } from '../gemini.mjs';
import { FISH_PRESETS } from '../voice-providers.mjs';
import { pickVoice, pickedVoice, voicesFromLooks } from '../voicepick.mjs';

const JARVIS = 'e13fa398a7f445a685316a3de6089ce7', SARAH = '933563129e564b19a115bedd57b7406a';
const moved = (saved) => { const c = structuredClone(saved); voicesFromLooks(c); return c; };

// Every character's voice can still be picked, under an id that has its "One sec." recordings shipped with the app (the
// JARVIS entry in Settings once had an id no voice answers to).
assert.deepEqual(FISH_PRESETS.map((v) => v.name), ['JARVIS', 'Sarah', 'Adrian', 'Rita X', 'Ultren', 'GlayOS']);
const { sets } = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../beats/index.json', import.meta.url)), 'utf8'));
for (const v of FISH_PRESETS) assert.ok(sets[`${v.id}:drama-3`] && sets[`${v.id}:s2.1-pro`], `${v.name} has its recordings`);

// A fresh install sounds as it did, and each service keeps its own pick.
assert.equal(pickedVoice({}, 'fish'), JARVIS);
assert.equal(pickedVoice({}, 'gemini'), 'Charon');
assert.equal(pickedVoice({}, 'openai'), 'coral');
assert.equal(pickedVoice({}, 'voicestudio'), null, "VoiceStudio: the engine's own");
const c = {};
pickVoice(c, 'fish', SARAH); pickVoice(c, 'gemini', 'Kore');
assert.deepEqual([pickedVoice(c, 'fish'), pickedVoice(c, 'gemini'), pickedVoice(c, 'openai')], [SARAH, 'Kore', 'coral']);
pickVoice(c, 'fish', null);
assert.equal(pickedVoice(c, 'fish'), JARVIS, 'cleared: the default again');

// A saved character becomes the sphere with that character's voice, for every service.
for (const [look, fish, gemini] of [
  ['jarvis', JARVIS, 'Charon'], ['sarah', SARAH, 'Sulafat'], ['adrian', 'bf322df2096a46f18c579d0baa36f41d', 'Achird'], ['rita', '84aadb575ed74e9aa44ba7ab8619d1a1', 'Despina'],
  ['ultren', '06cfdb3653a4496983d6ad77f98cc184', 'Algenib'], ['glayos', 'ee885900b0874d12b1c3439d1e56cc95', 'Erinome'], ['classic', JARVIS, 'Charon'],
]) {
  const m = moved({ look });
  assert.deepEqual([pickedVoice(m, 'fish'), pickedVoice(m, 'gemini')], [fish, gemini], look);
  assert.ok(!('look' in m), 'no look is left in the settings');
  assert.ok(GEMINI_VOICES.some((v) => v.id === gemini));
}
// What was picked for that character wins over its own; other characters' picks were never heard and go.
const picks = moved({ look: 'sarah', geminiVoices: { sarah: 'Puck', jarvis: 'Kore' }, studioVoices: { sarah: 'my-voice' }, ttsVoices: { openai: 'sage' } });
assert.deepEqual(picks, { ttsVoices: { fish: SARAH, gemini: 'Puck', voicestudio: 'my-voice', openai: 'sage' } });
// From before voices were per character.
assert.deepEqual(moved({ look: 'jarvis', geminiVoice: 'Leda', studioVoice: 'old' }).ttsVoices, { gemini: 'Leda', voicestudio: 'old' });
// A Fish voice picked in Settings was forgotten at the next start: it's the one from now on. Another service's isn't.
assert.equal(pickedVoice(moved({ look: 'jarvis', tts: 'fish', activeVoice: SARAH }), 'fish'), SARAH);
assert.equal(pickedVoice(moved({ look: 'jarvis', tts: 'fish', activeVoice: 'e13fa398a7f445a68e1f4dbaa79272f1' }), 'fish'), JARVIS, 'the wrong JARVIS id is put right');
assert.equal(pickedVoice(moved({ look: 'jarvis', tts: 'fish', activeVoice: 'Kore', customVoiceId: 'myOwnClonedVoice1234' }), 'fish'), JARVIS);
const clone = 'abcdefabcdefabcdefabcdefabcdef12';
assert.equal(pickedVoice(moved({ look: 'jarvis', tts: 'fish', activeVoice: SARAH, customVoiceId: clone }), 'fish'), clone, 'an own voice id was typed in on purpose');
// Done once: settings without a look are left alone.
const now = { ttsVoices: { fish: SARAH }, customVoiceId: clone, tts: 'fish' };
assert.deepEqual(moved(now), now);
console.log('voicepick tests: passed');
