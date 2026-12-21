import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const invoke = promisify(execFile);
async function native(...args) {
  const bin = process.env.TANDEM_HANDS || process.env.JARVIS_HANDS;
  if (!bin) throw Error('Native hands helper unavailable');
  const { stdout } = await invoke(bin, args, { timeout: 5000 });
  const result = JSON.parse(stdout);
  if (!result.ok) throw Error('Window unavailable');
  return result;
}

export function windowLive(call, ask, changed, hands = native) {
  let current;
  const stop = () => {
    if (!current) return;
    clearTimeout(current.timer);
    current = undefined;
    changed();
  };
  async function toggle() {
    if (current) return stop();
    const session = call.session;
    if (!session) throw Error('Start Gemini Live first');
    const { windows } = await hands('windows');
    const win = windows.find(w => w.frontApp) ?? windows[0];
    if (!win?.id || !win.pid || !win.title) throw Error('Select a named window and allow Screen Recording');
    if (await ask({ prompt: 'Share ' + win.app + ' · ' + win.title.slice(0, 60) + ' with Gemini Live for 60s?', choices: ['Share window', 'Cancel'] }) !== 'yes') return;
    if (session !== call.session || current) return;
    const run = current = { app: win.app, until: Date.now() + 60000 };
    changed();
    const valid = () => current === run && session === call.session && Date.now() < run.until;
    async function tick() {
      if (!valid()) { if (current === run) stop(); return; }
      const dir = await mkdtemp(join(tmpdir(), 'tandem-frame-'));
      try {
        if (!valid()) { if (current === run) stop(); return; }
        const file = join(dir, 'frame.jpg');
        const result = await hands('freefall-frame', file, 'window:' + win.id, '1024', run.hash ?? '', String(win.pid));
        if (result.changed && valid()) {
          const image = await readFile(file);
          if (valid()) call.pushImage(image, 'image/jpeg');
          run.hash = result.hash;
        }
      } finally { await rm(dir, { recursive: true, force: true }); }
      if (current === run) run.timer = setTimeout(() => tick().catch(() => { if (current === run) stop(); }), 1000);
    }
    try { await tick(); } catch (error) { if (current === run) stop(); throw error; }
  }
  return { toggle, stop, get app() { return current?.app; } };
}
