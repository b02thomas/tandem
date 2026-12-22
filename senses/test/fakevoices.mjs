// Loaded ahead of sidekick.mjs (node --import, tests only): OpenAI and ElevenLabs answer from here, never the network.
// Each spoken sentence is logged to FAKE_VOICE_LOG with the voice it was asked for.
import fs from 'node:fs';

const real = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url ?? url);
  if (u.hostname !== 'api.openai.com' && u.hostname !== 'api.elevenlabs.io') return real(url, init);
  const eleven = /^\/v1\/text-to-speech\/([^/]+)/.exec(u.pathname);
  if (u.pathname !== '/v1/audio/speech' && !eleven) return Response.json({});
  const body = JSON.parse(init.body);
  fs.appendFileSync(process.env.FAKE_VOICE_LOG, `${JSON.stringify({ host: u.hostname, voice: eleven ? eleven[1] : body.voice, text: body.input ?? body.text })}\n`);
  return new Response(Buffer.alloc(4800, 1));
};
