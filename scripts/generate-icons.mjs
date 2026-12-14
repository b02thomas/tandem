#!/usr/bin/env node
// Deterministically generates all Tandem desktop icons (macOS .icns, Windows .ico, PNGs) and the macOS DMG background
// from the canonical Tandem Open Ring brand mark (ui/motion/index.js:14-16).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const iconsDir = resolve(root, 'desktop/icons');
const dmgDir = resolve(root, 'desktop/dmg');
const require = createRequire(import.meta.url);
const { chromium } = require(resolve(root, 'ui/node_modules/@playwright/test'));

// Canonical Tandem Open Ring + Blue Dot geometry (ui/motion/index.js:14-16).
// Apple macOS Big Sur+ squircle inset (~9.6% margin on a 1024 canvas = 828x828 squircle) so Dock & Finder proportions match native macOS apps.
const iconHtml = (edgeToEdge = false) => {
  const pad = edgeToEdge ? 0 : 9.6;
  const size = 100 - pad * 2;
  const rx = size * 0.225;
  const ringScale = size * 0.0072;
  const ringOff = pad + (size - 100 * ringScale) / 2;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
    svg { display: block; width: 100vw; height: 100vh; }
  </style></head><body>
  <svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1E1E24"/>
        <stop offset="100%" stop-color="#070709"/>
      </linearGradient>
      <radialGradient id="glow" cx="73%" cy="27%" r="55%">
        <stop offset="0%" stop-color="#0070F3" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#0070F3" stop-opacity="0"/>
      </radialGradient>
      <filter id="sh" x="-15%" y="-15%" width="130%" height="135%">
        <feDropShadow dx="0" dy="2.2" stdDeviation="2.4" flood-color="#000000" flood-opacity="0.46"/>
      </filter>
    </defs>
    <g filter="${edgeToEdge ? '' : 'url(#sh)'}">
      <rect x="${pad}" y="${pad}" width="${size}" height="${size}" rx="${rx}" fill="url(#bg)"/>
      <rect x="${pad}" y="${pad}" width="${size}" height="${size}" rx="${rx}" fill="url(#glow)"/>
      <rect x="${pad + 0.45}" y="${pad + 0.45}" width="${size - 0.9}" height="${size - 0.9}" rx="${rx - 0.45}" fill="none" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="0.9"/>
    </g>
    <g transform="translate(${ringOff} ${ringOff}) scale(${ringScale})">
      <path d="M82.68 45.41A33 33 0 1 1 54.59 17.32" fill="none" stroke="#FAFAFA" stroke-width="13" stroke-linecap="round"/>
      <circle cx="73.33" cy="26.67" r="9.2" fill="#0070F3"/>
    </g>
  </svg></body></html>`;
};

// DMG installer backdrop matching desktop/tauri.macos.conf.json (660x400, app at 165,222, Applications at 495,222).
const dmgHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; padding: 0; width: 660px; height: 400px; background: #0A0A0C; color: #EDEDED;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Display", sans-serif; overflow: hidden; }
  .wrap { position: relative; width: 660px; height: 400px;
    background: radial-gradient(360px 220px at 330px 70px, rgba(0,112,243,0.14), transparent 75%),
                linear-gradient(180deg, #111115 0%, #09090B 100%); }
  .hdr { position: absolute; top: 38px; left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 20px; font-weight: 650; letter-spacing: -0.025em; color: #FAFAFA; }
  .sub { font-size: 12.5px; color: #8E8E98; letter-spacing: -0.005em; }
  .slot { position: absolute; width: 124px; height: 124px; border-radius: 28px;
    background: rgba(255,255,255,0.025); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08); transform: translate(-50%, -50%); }
  .arrow { position: absolute; left: 330px; top: 222px; transform: translate(-50%, -50%); display: flex; align-items: center; gap: 6px; opacity: 0.72; }
</style></head><body>
  <div class="wrap">
    <div class="hdr">
      <div class="brand">
        <svg width="24" height="24" viewBox="0 0 100 100" fill="none">
          <path d="M82.68 45.41A33 33 0 1 1 54.59 17.32" stroke="#FAFAFA" stroke-width="13" stroke-linecap="round"/>
          <circle cx="73.33" cy="26.67" r="9.2" fill="#0070F3"/>
        </svg>
        <span>Tandem</span>
      </div>
      <div class="sub">Drag Tandem to Applications to install</div>
    </div>
    <div class="slot" style="left:165px;top:222px"></div>
    <div class="arrow">
      <svg width="84" height="28" viewBox="0 0 84 28" fill="none">
        <path d="M6 14H74M64 5L75 14L64 23" stroke="#0070F3" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>
    <div class="slot" style="left:495px;top:222px"></div>
  </div>
</body></html>`;

function buildIco(pngBuffersWithSizes) {
  const count = pngBuffersWithSizes.length;
  const header = Buffer.alloc(6 + count * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);
  let offset = header.length;
  for (let i = 0; i < count; i++) {
    const { size, buf } = pngBuffersWithSizes[i];
    const entry = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(buf.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += buf.length;
  }
  return Buffer.concat([header, ...pngBuffersWithSizes.map((x) => x.buf)]);
}

const scratch = mkdtempSync(join(tmpdir(), 'tandem-icons-'));
const iconset = join(scratch, 'Tandem.iconset');
mkdirSync(iconset, { recursive: true });
mkdirSync(iconsDir, { recursive: true });
mkdirSync(dmgDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
try {
  async function renderPng(html, width, height, outPath, scale = 1) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: outPath, omitBackground: html.includes('background: transparent') });
    await context.close();
  }

  // 1. macOS .iconset (padded Big Sur+ squircle)
  const macHtml = iconHtml(false);
  const iconsetPairs = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];
  for (const [name, px] of iconsetPairs) {
    await renderPng(macHtml, px, px, join(iconset, name));
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(iconsDir, 'icon.icns')]);

  // 2. Standard Tauri PNG targets
  const pngTargets = [
    ['32x32.png', 32, false],
    ['64x64.png', 64, false],
    ['128x128.png', 128, false],
    ['128x128@2x.png', 256, false],
    ['icon.png', 512, false],
    ['Square30x30Logo.png', 30, true],
    ['Square44x44Logo.png', 44, true],
    ['Square71x71Logo.png', 71, true],
    ['Square89x89Logo.png', 89, true],
    ['Square107x107Logo.png', 107, true],
    ['Square142x142Logo.png', 142, true],
    ['Square150x150Logo.png', 150, true],
    ['Square284x284Logo.png', 284, true],
    ['Square310x310Logo.png', 310, true],
    ['StoreLogo.png', 50, true],
  ];
  const tileHtml = iconHtml(true);
  for (const [name, px, edge] of pngTargets) {
    await renderPng(edge ? tileHtml : macHtml, px, px, join(iconsDir, name));
  }

  // 3. Multi-resolution icon.ico (16, 32, 48, 256)
  const icoSizes = [16, 32, 48, 256];
  const icoEntries = [];
  for (const px of icoSizes) {
    const p = join(scratch, `ico-${px}.png`);
    await renderPng(tileHtml, px, px, p);
    icoEntries.push({ size: px, buf: readFileSync(p) });
  }
  writeFileSync(join(iconsDir, 'icon.ico'), buildIco(icoEntries));

  // 4. macOS DMG background (660x400 @1x + 1320x800 @2x HiDPI TIFF)
  const dmg1x = join(scratch, 'dmg.png');
  const dmg2x = join(scratch, 'dmg@2x.png');
  await renderPng(dmgHtml, 660, 400, dmg1x, 1);
  await renderPng(dmgHtml, 660, 400, dmg2x, 2);
  execFileSync('tiffutil', ['-cathidpicheck', dmg1x, dmg2x, '-out', join(dmgDir, 'background.tiff')]);

  console.log('Generated Tandem icons and HiDPI DMG background successfully.');
} finally {
  await browser.close();
  rmSync(scratch, { recursive: true, force: true });
}
