// One sphere: voice, notch, computer use, background agents, the panel and onboarding all draw with ui/sphere.js.
// The LED renderers (dither grid, globe, characters) must not come back. Run: npm test
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ui = (p) => fileURLToPath(new URL(`../../ui/${p}`, import.meta.url));
const src = (p) => readFileSync(ui(p), 'utf8');

for (const gone of ['10-dither.js', '12-sidekick.js', 'jarvis.js', 'people.js']) assert.ok(!existsSync(ui(`overlay/${gone}`)), `${gone} is gone`);

// Every page that shows the sphere loads the shared renderer, and none loads an LED one.
for (const page of ['overlay/desktop.html', 'overlay/panel/index.html', 'onboarding/index.html']) {
  const scripts = [...src(page).matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.some((s) => /(^|\/)sphere\.js$/.test(s)), `${page} loads sphere.js`);
  assert.ok(!scripts.some((s) => /dither|sidekick|people\.js|jarvis\/jarvis\.js/.test(s)), `${page} loads no LED renderer`);
}

const LED = /ditherKit|bayer|R\.(people|jarvis)\b|Jarvis\.(people|jarvis)\b|NOTCH_PALS|image-rendering:\s*pixelated|LED (globe|renderer|grid|matrix)/i;
const files = [...readdirSync(ui('overlay')).filter((f) => f.endsWith('.js')).map((f) => `overlay/${f}`), 'overlay/panel/panel.js', 'onboarding/onboarding.js', 'onboarding/onboarding.css'];
for (const f of files) assert.ok(!LED.test(src(f)), `${f}: ${LED.exec(src(f))?.[0]}`);

// The ones that draw a sphere draw this one.
for (const f of ['body.js', 'companion.js', 'notch.js', 'minis.js', 'panel/panel.js']) assert.match(src(`overlay/${f}`), /TandemSphere/, `${f} draws the shared sphere`);
assert.match(src('onboarding/onboarding.js'), /TandemSphere/);

console.log('one-sphere tests: passed');
