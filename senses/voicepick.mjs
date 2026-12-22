// Which voice speaks: one per service (config.ttsVoices), kept when another service is picked.
// It used to follow the look, an LED character with its own voice. The characters are gone; voicesFromLooks carries the
// voice a saved setup was heard in over, once.
import { PROVIDERS } from './speaker.mjs';
import { FISH_PRESETS } from './voice-providers.mjs';

const fishNamed = (name) => FISH_PRESETS.find((v) => v.name === name).id;
const LOOK_VOICES = {
  jarvis: { fish: fishNamed('JARVIS'), gemini: 'Charon' },
  glayos: { fish: fishNamed('GlayOS'), gemini: 'Erinome' },
  ultren: { fish: fishNamed('Ultren'), gemini: 'Algenib' },
  sarah: { fish: fishNamed('Sarah'), gemini: 'Sulafat' },
  adrian: { fish: fishNamed('Adrian'), gemini: 'Achird' },
  rita: { fish: fishNamed('Rita X'), gemini: 'Despina' },
};
// What a fresh install speaks in; the other services have their own default, VoiceStudio its engine's (null).
const DEFAULTS = LOOK_VOICES.jarvis;

export const pickedVoice = (config, service) => config.ttsVoices?.[service] ?? DEFAULTS[service] ?? PROVIDERS[service]?.defaultVoice ?? null;

/** voice: null goes back to the default. */
export function pickVoice(config, service, voice) {
  config.ttsVoices = { ...config.ttsVoices, [service]: voice || null };
}

const FISH_ID = /^[0-9a-f]{32}$/;
const NO_SUCH_VOICE = 'e13fa398a7f445a68e1f4dbaa79272f1'; // what Settings once saved for JARVIS

/** Settings from when each look had its voices → one voice per service. Without a saved look there's nothing to do. */
export function voicesFromLooks(config) {
  if (!('look' in config)) return;
  const { look, geminiVoice, studioVoice, geminiVoices, studioVoices, activeVoice } = config;
  for (const k of ['look', 'geminiVoice', 'studioVoice', 'geminiVoices', 'studioVoices', 'activeVoice']) delete config[k];
  // A Fish voice picked in Settings: heard until the app closed, then the look's was back.
  const fish = config.tts === 'fish' ? [config.customVoiceId, activeVoice].find((v) => FISH_ID.test(v ?? '') && v !== NO_SUCH_VOICE) : null;
  const own = look === 'jarvis' ? {} : LOOK_VOICES[look] ?? {};
  const heard = { fish: fish ?? own.fish, gemini: geminiVoices?.[look] ?? geminiVoice ?? own.gemini, voicestudio: studioVoices?.[look] ?? studioVoice };
  config.ttsVoices = { ...Object.fromEntries(Object.entries(heard).filter(([, v]) => v)), ...config.ttsVoices };
}
