// Extended Voice & TTS providers for Tandem Voice Studio (Phase 7 M32).
// Adds OpenAI TTS (gpt-4o-mini-tts), ElevenLabs (BYOK streaming + custom voice catalog),
// Kokoro-82M local ONNX catalog (Notchling pattern), macOS system/Enhanced voices,
// German/English filler beats (Füllwörter), and instant audio preview.
import { execFile } from 'node:child_process';
import { GEMINI_VOICES } from './gemini.mjs';

export const BEATS_DE = [
  'Einen Moment.', 'Ich schau kurz nach.', 'Alles klar, Sekunde.', 'Bin dran.',
  'Gleich da.', 'Ich prüfe das kurz.', 'Verstanden, einen Augenblick.', 'Sekunde bitte.',
  'Schau ich mir an.', 'Momentchen.', 'Klar, ich prüf das.', 'Einen kleinen Moment.',
  'Alles klar, ich schaue.', 'Kurz warten.', 'Gleich fertig.', 'Mach ich sofort.',
];

export const BEATS_EN = [
  'One sec.', 'On it.', 'Hang on.', 'Hold on.', 'Got it.', 'Okay.', 'Sure.', 'Right.',
  'Checking.', "Let's see.", 'Sure thing.', 'Coming up.', 'One moment.', 'Right, sec.',
];

export function beatsForLang(lang = 'auto') {
  const s = String(lang || '').toLowerCase();
  if (s.startsWith('de')) return BEATS_DE;
  if (s.startsWith('en')) return BEATS_EN;
  const sys = String(process.env.LANG || process.env.LC_ALL || '').toLowerCase();
  return sys.startsWith('de') ? BEATS_DE : BEATS_EN;
}

export const OPENAI_VOICES = [
  { id: 'alloy', name: 'Alloy', style: 'Balanced · Neutral', lang: 'multi' },
  { id: 'ash', name: 'Ash', style: 'Warm · Conversational', lang: 'multi' },
  { id: 'ballad', name: 'Ballad', style: 'Expressive · Soft', lang: 'multi' },
  { id: 'coral', name: 'Coral', style: 'Clear · Friendly', lang: 'multi' },
  { id: 'echo', name: 'Echo', style: 'Calm · Deep', lang: 'multi' },
  { id: 'fable', name: 'Fable', style: 'Storyteller · Warm', lang: 'multi' },
  { id: 'nova', name: 'Nova', style: 'Bright · Natural', lang: 'multi' },
  { id: 'onyx', name: 'Onyx', style: 'Deep · Authoritative', lang: 'multi' },
  { id: 'sage', name: 'Sage', style: 'Calm · Thoughtful', lang: 'multi' },
  { id: 'shimmer', name: 'Shimmer', style: 'Gentle · Clear', lang: 'multi' },
  { id: 'verse', name: 'Verse', style: 'Dynamic · Natural', lang: 'multi' },
];

export const ELEVENLABS_PRESETS = [
  { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', style: 'Calm · Multilingual', lang: 'multi' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', style: 'Soft · Natural', lang: 'multi' },
  { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni', style: 'Well-rounded · Clear', lang: 'multi' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', style: 'Deep · Narrative', lang: 'multi' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', name: 'Josh', style: 'Young · Conversational', lang: 'multi' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', style: 'Authoritative · Crisp', lang: 'multi' },
];

export const KOKORO_VOICES = [
  { id: 'af_heart', name: 'Heart (Kokoro)', style: 'Local ONNX · Clearest', lang: 'en' },
  { id: 'af_bella', name: 'Bella (Kokoro)', style: 'Local ONNX · Warm', lang: 'en' },
  { id: 'af_sarah', name: 'Sarah (Kokoro)', style: 'Local ONNX · Soft', lang: 'en' },
  { id: 'am_puck', name: 'Puck (Kokoro)', style: 'Local ONNX · Upbeat', lang: 'en' },
  { id: 'am_adam', name: 'Adam (Kokoro)', style: 'Local ONNX · Calm', lang: 'en' },
  { id: 'bf_emma', name: 'Emma (Kokoro UK)', style: 'Local ONNX · British', lang: 'en' },
  { id: 'bm_george', name: 'George (Kokoro UK)', style: 'Local ONNX · British', lang: 'en' },
];

export const FISH_PRESETS = [
  { id: 'e13fa398a7f445a68e1f4dbaa79272f1', name: 'JARVIS', style: 'Calm · Butler', lang: 'multi' },
  { id: '933563129e564b19a115bedd57b7406a', name: 'Sarah', style: 'Friendly · Warm', lang: 'multi' },
  { id: 'bf322df2096a46f18c579d0baa36f41d', name: 'Adrian', style: 'Relaxed · Clear', lang: 'multi' },
  { id: '84aadb575ed74e9aa44ba7ab8619d1a1', name: 'Rita X', style: 'Crisp · Organised', lang: 'multi' },
];

export const OPENAI_RATE = 24000;
export const ELEVEN_RATE = 24000;

export async function listMacVoices() {
  if (process.platform !== 'darwin') return [];
  return new Promise((resolve) => {
    execFile('say', ['-v', '?'], { timeout: 3000 }, (err, stdout) => {
      if (err || !stdout) return resolve([
        { id: 'Anna', name: 'Anna (Deutsch)', style: 'macOS Offline · de_DE', lang: 'de-DE' },
        { id: 'Daniel', name: 'Daniel (UK)', style: 'macOS Offline · en_GB', lang: 'en-GB' },
        { id: 'Samantha', name: 'Samantha (US)', style: 'macOS Offline · en_US', lang: 'en-US' },
      ]);
      const out = [];
      for (const line of stdout.split('\n')) {
        const m = line.match(/^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/);
        if (!m) continue;
        const [, name, loc] = m;
        if (!loc.startsWith('de_') && !loc.startsWith('en_')) continue;
        const cleanName = name.trim();
        if (/^(Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Trinoids|Whisper|Wobble|Zarvox)/i.test(cleanName)) continue;
        out.push({
          id: cleanName,
          name: cleanName,
          style: `macOS Offline · ${loc.replace('_', '-')}`,
          lang: loc.replace('_', '-'),
        });
      }
      out.sort((a, b) => (b.lang.startsWith('de') ? 1 : 0) - (a.lang.startsWith('de') ? 1 : 0) || a.name.localeCompare(b.name));
      resolve(out.slice(0, 24));
    });
  });
}

export async function openaiAccount(key, { fetchImpl = fetch, timeout = 5000 } = {}) {
  try {
    const r = await fetchImpl('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeout),
    });
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    return r.ok ? { ok: true, credit: null } : { ok: false, reason: 'network' };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

export async function elevenLabsAccount(key, { fetchImpl = fetch, timeout = 5000 } = {}) {
  try {
    const r = await fetchImpl('https://api.elevenlabs.io/v1/user', {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(timeout),
    });
    if (r.status === 401 || r.status === 403) return { ok: false, reason: 'key' };
    return r.ok ? { ok: true, credit: null } : { ok: false, reason: 'network' };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

export async function fetchElevenLabsVoices(key, { fetchImpl = fetch, timeout = 5000 } = {}) {
  if (!key) return ELEVENLABS_PRESETS;
  try {
    const r = await fetchImpl('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': key },
      signal: AbortSignal.timeout(timeout),
    });
    if (!r.ok) return ELEVENLABS_PRESETS;
    const j = await r.json().catch(() => ({}));
    const list = Array.isArray(j?.voices) ? j.voices : [];
    if (!list.length) return ELEVENLABS_PRESETS;
    return list.slice(0, 40).map((v) => ({
      id: String(v.voice_id),
      name: String(v.name || v.voice_id),
      style: String(v.category || v.labels?.description || 'ElevenLabs'),
      lang: 'multi',
    }));
  } catch {
    return ELEVENLABS_PRESETS;
  }
}

/** OpenAI Streaming PCM TTS (`gpt-4o-mini-tts`), same Voice shape as FishVoice / GeminiVoice. */
export class OpenAIVoice {
  constructor({ key, voice = 'coral', model = 'gpt-4o-mini-tts', speed = 1.0, instructions = '', fetchImpl = fetch, onAudio, onEnd, onError }) {
    Object.assign(this, { key, voice, model, speed, instructions, fetchImpl, onAudio, onEnd, onError });
    this.queue = [];
    this.ended = false;
    this.aborted = false;
    this.running = false;
    this.heard = false;
    this.ctrl = null;
  }
  open() {}
  say(text) {
    if (this.aborted || !String(text || '').trim()) return;
    this.queue.push(String(text).trim());
    this._pump();
  }
  end() {
    this.ended = true;
    this._pump();
  }
  abort() {
    this.aborted = true;
    try { this.ctrl?.abort(); } catch {}
  }
  async _pump() {
    if (this.running || this.aborted) return;
    if (!this.queue.length) {
      if (this.ended) this.onEnd?.();
      return;
    }
    this.running = true;
    const sentence = this.queue.shift();
    this.ctrl = new AbortController();
    try {
      const r = await this.fetchImpl('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model || 'gpt-4o-mini-tts',
          voice: this.voice || 'coral',
          input: sentence,
          response_format: 'pcm',
          speed: Math.max(0.7, Math.min(1.5, Number(this.speed || 1.0))),
          ...(this.instructions ? { instructions: this.instructions } : {}),
        }),
        signal: this.ctrl.signal,
      });
      if (!r.ok) {
        const err = new Error(`OpenAI TTS HTTP ${r.status}`);
        err.status = r.status;
        err.heard = this.heard;
        this.running = false;
        this.onError?.(err);
        return;
      }
      const reader = r.body?.getReader?.();
      if (reader) {
        let odd = null;
        while (!this.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value?.length) continue;
          let buf = odd ? Buffer.concat([odd, Buffer.from(value)]) : Buffer.from(value);
          odd = buf.length & 1 ? buf.subarray(buf.length - 1) : null;
          if (odd) buf = buf.subarray(0, buf.length - 1);
          if (buf.length) { this.heard = true; this.onAudio?.(buf); }
        }
      } else {
        const ab = await r.arrayBuffer();
        const buf = Buffer.from(ab);
        if (buf.length >= 2) { this.heard = true; this.onAudio?.(buf.subarray(0, buf.length & ~1)); }
      }
    } catch (err) {
      if (!this.aborted) {
        err.heard = this.heard;
        this.running = false;
        this.onError?.(err);
        return;
      }
    }
    this.running = false;
    if (!this.aborted) this._pump();
  }
}

/** ElevenLabs Streaming PCM TTS (24 kHz), same Voice shape as FishVoice / GeminiVoice. */
export class ElevenLabsVoice {
  constructor({ key, voice = ELEVENLABS_PRESETS[0].id, model = 'eleven_multilingual_v2', fetchImpl = fetch, onAudio, onEnd, onError }) {
    Object.assign(this, { key, voice, model, fetchImpl, onAudio, onEnd, onError });
    this.queue = [];
    this.ended = false;
    this.aborted = false;
    this.running = false;
    this.heard = false;
    this.ctrl = null;
  }
  open() {}
  say(text) {
    if (this.aborted || !String(text || '').trim()) return;
    this.queue.push(String(text).trim());
    this._pump();
  }
  end() { this.ended = true; this._pump(); }
  abort() { this.aborted = true; try { this.ctrl?.abort(); } catch {} }
  async _pump() {
    if (this.running || this.aborted) return;
    if (!this.queue.length) {
      if (this.ended) this.onEnd?.();
      return;
    }
    this.running = true;
    const sentence = this.queue.shift();
    this.ctrl = new AbortController();
    try {
      const vid = encodeURIComponent(this.voice || ELEVENLABS_PRESETS[0].id);
      const r = await this.fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${vid}/stream?output_format=pcm_24000`, {
        method: 'POST',
        headers: { 'xi-api-key': this.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sentence, model_id: this.model || 'eleven_multilingual_v2' }),
        signal: this.ctrl.signal,
      });
      if (!r.ok) {
        const err = new Error(`ElevenLabs HTTP ${r.status}`);
        err.status = r.status;
        err.heard = this.heard;
        this.running = false;
        this.onError?.(err);
        return;
      }
      const ab = await r.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length >= 2) { this.heard = true; this.onAudio?.(buf.subarray(0, buf.length & ~1)); }
    } catch (err) {
      if (!this.aborted) {
        err.heard = this.heard;
        this.running = false;
        this.onError?.(err);
        return;
      }
    }
    this.running = false;
    if (!this.aborted) this._pump();
  }
}

let activePreviewProc = null;
export function playMacPreview(voice, text, speed = 1.0) {
  if (process.platform !== 'darwin') return false;
  if (activePreviewProc) { try { activePreviewProc.kill(); } catch {} activePreviewProc = null; }
  const rate = Math.round(180 * Math.max(0.75, Math.min(1.45, Number(speed || 1.0))));
  const args = voice ? ['-v', String(voice), '-r', String(rate), String(text)] : ['-r', String(rate), String(text)];
  const proc = execFile('say', args, (err) => {
    if (activePreviewProc === proc) activePreviewProc = null;
    if (err && !proc.killed && voice) {
      const fb = execFile('say', ['-r', String(rate), String(text)], () => { if (activePreviewProc === fb) activePreviewProc = null; });
      activePreviewProc = fb;
    }
  });
  activePreviewProc = proc;
  return true;
}

export async function buildVoiceCatalog({ config, keys, elevenKey = null, wakeMic = null }) {
  const elevenVoices = await fetchElevenLabsVoices(elevenKey);
  return {
    providers: [
      { id: 'gemini', name: 'Gemini TTS & Live', count: GEMINI_VOICES.length, hasKey: !!keys.gemini, local: false, voices: GEMINI_VOICES.map((v) => ({ id: v.id, name: v.id, style: v.style, lang: 'multi' })) },
      { id: 'openai', name: 'OpenAI TTS (gpt-4o-mini-tts)', count: OPENAI_VOICES.length, hasKey: !!keys.openai, local: false, voices: OPENAI_VOICES },
      { id: 'fish', name: 'Fish Audio (Drama 3 / Custom ID)', count: FISH_PRESETS.length, hasKey: !!keys.fish, local: false, customId: true, voices: FISH_PRESETS },
      { id: 'elevenlabs', name: 'ElevenLabs (Studio & Clone)', count: elevenVoices.length, hasKey: !!keys.elevenlabs, local: false, customId: true, voices: elevenVoices },
      { id: 'kokoro', name: 'Kokoro-82M (Lokal · Apple Silicon)', count: KOKORO_VOICES.length, hasKey: true, local: true, voices: KOKORO_VOICES },
    ],
    config: {
      voiceMode: config.voiceMode || 'classic',
      tts: config.tts || 'gemini',
      liveVoice: config.liveVoice || 'Sulafat',
      voice: config.activeVoice || config.liveVoice || 'Sulafat',
      customVoiceId: config.customVoiceId || '',
      speechLang: config.speechLang || 'de-DE',
      speechSpeed: Number(config.speechSpeed || 1.0),
      beatsEnabled: config.beatsEnabled !== false,
      bargeInSensitivity: config.bargeInSensitivity || 'normal',
      replies: config.replies || 'text',
    },
    ...(wakeMic ? { wakeMic } : {}),
    beats: {
      de: BEATS_DE,
      en: BEATS_EN,
    },
  };
}
