// Loaded ahead of sidekick.mjs (node --import, tests only): the voice services answer from here, never the network.
// Each spoken sentence is logged to FAKE_VOICE_LOG with the voice it was asked for.
import fs from 'node:fs';
import { decode, encode } from '../msgpack.mjs';

const PCM = Buffer.alloc(4800, 1);
const log = (host, voice, text) => fs.appendFileSync(process.env.FAKE_VOICE_LOG, `${JSON.stringify({ host, voice, text: text.trim() })}\n`);

const real = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url ?? url);
  if (!['api.openai.com', 'api.elevenlabs.io', 'api.fish.audio', 'generativelanguage.googleapis.com'].includes(u.hostname)) return real(url, init);
  const eleven = /^\/v1\/text-to-speech\/([^/]+)/.exec(u.pathname);
  if (u.pathname.endsWith('/interactions')) {
    const body = JSON.parse(init.body);
    log(u.hostname, body.generation_config.speech_config[0].voice, body.input[0].content[0].text);
    return new Response(`data: ${JSON.stringify({ delta: { type: 'audio', data: PCM.toString('base64') } })}\n\n`);
  }
  if (u.pathname !== '/v1/audio/speech' && !eleven) return Response.json({});
  const body = JSON.parse(init.body);
  log(u.hostname, eleven ? eleven[1] : body.voice, body.input ?? body.text);
  return new Response(PCM);
};

const RealSocket = globalThis.WebSocket;
class FishSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(data) {
    const m = decode(data);
    if (m.event === 'start') this.voice = m.request.reference_id;
    if (m.event === 'text') { log('api.fish.audio', this.voice, m.text); this.reply({ event: 'audio', audio: PCM }); }
    if (m.event === 'stop') this.reply({ event: 'finish', reason: 'stop' });
  }
  reply(m) { setTimeout(() => this.onmessage?.({ data: encode(m) }), 0); }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = new Proxy(RealSocket, { construct: (T, [url, ...rest]) => (new URL(url).hostname === 'api.fish.audio' ? new FishSocket() : new T(url, ...rest)) });
