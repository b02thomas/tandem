// Local macOS application resolver: resolves installed & running apps by display name,
// bundle name, phonetic/ASR variants (e.g. "Aside", "A-Side", "Assay"), and bundle ID.
// Never guesses on ambiguity — returns candidates so Tandem asks instead of opening the wrong app.
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PHONETIC_ALIASES = new Map([
  // Aside ASR variants
  ['aside', 'aside'],
  ['asidebrowser', 'aside'],
  ['assay', 'aside'],
  ['assaybrowser', 'aside'],
  // Short Microsoft / Google / Dev names
  ['outlook', 'microsoftoutlook'],
  ['word', 'microsoftword'],
  ['excel', 'microsoftexcel'],
  ['powerpoint', 'microsoftpowerpoint'],
  ['teams', 'microsoftteams'],
  ['chrome', 'googlechrome'],
  ['vscode', 'visualstudiocode'],
  ['code', 'visualstudiocode'],
  // German macOS localized app names -> canonical English bundle names
  ['notizen', 'notes'],
  ['nachrichten', 'messages'],
  ['kalender', 'calendar'],
  ['erinnerungen', 'reminders'],
  ['rechner', 'calculator'],
  ['taschenrechner', 'calculator'],
  ['vorschau', 'preview'],
  ['einstellungen', 'systemsettings'],
  ['systemeinstellungen', 'systemsettings'],
  ['kontakte', 'contacts'],
  ['fotos', 'photos'],
  ['musik', 'music'],
  ['karten', 'maps'],
  ['wetter', 'weather'],
  ['uhr', 'clock'],
  ['buecher', 'books'],
  ['bücher', 'books'],
  ['kurzbefehle', 'shortcuts'],
]);

function nameTokens(name) {
  return String(name || '')
    .replace(/\.app$/i, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function normalizeAppKey(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/\.app$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return PHONETIC_ALIASES.get(cleaned) || cleaned;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function parsePlistStrings(xml) {
  const get = (key) => {
    const m = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
    return m ? m[1].trim() : '';
  };
  return {
    bundleId: get('CFBundleIdentifier'),
    displayName: get('CFBundleDisplayName'),
    bundleName: get('CFBundleName'),
  };
}

let cachedApps = null;
let cachedAt = 0;
const CACHE_TTL_MS = 30_000;

export async function scanMacApps(roots = ['/Applications', join(homedir(), 'Applications'), '/System/Applications']) {
  const now = Date.now();
  if (cachedApps && now - cachedAt < CACHE_TTL_MS && roots.length === 3 && roots[0] === '/Applications') {
    return cachedApps;
  }
  const found = [];
  const seenBundle = new Set();
  const addBundle = async (full) => {
    const fallbackName = basename(full, '.app');
    let meta = { bundleId: '', displayName: '', bundleName: '' };
    try {
      const plist = await readFile(join(full, 'Contents', 'Info.plist'), 'utf8');
      meta = parsePlistStrings(plist);
    } catch { /* binary plist or unreadable: fall back to folder name */ }
    const name = meta.displayName || meta.bundleName || fallbackName;
    const key = meta.bundleId || full;
    if (seenBundle.has(key)) return;
    seenBundle.add(key);
    found.push({
      name,
      fallbackName,
      bundleName: meta.bundleName || fallbackName,
      bundleId: meta.bundleId || '',
      path: full,
    });
  };
  const visit = async (dir, depth) => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      const full = join(dir, ent.name);
      if (ent.name.endsWith('.app')) {
        await addBundle(full);
      } else if (depth < 1 && !ent.name.startsWith('.')) {
        await visit(full, depth + 1);
      }
    }
  };
  for (const root of roots) await visit(root, 0);
  // Spotlight fallback discovers apps outside standard /Applications (e.g. Setapp, Homebrew, nested folders).
  if (process.platform === 'darwin' && roots.length === 3 && roots[0] === '/Applications') {
    try {
      const { stdout } = await execFileAsync('/usr/bin/mdfind', ['kMDItemContentType == "com.apple.application-bundle"'], { timeout: 2500, maxBuffer: 2 * 1024 * 1024 });
      for (const line of stdout.split('\n')) {
        const p = line.trim();
        if (p && p.endsWith('.app') && !p.includes('/Trash/') && !p.includes('/target/')) {
          await addBundle(p);
        }
      }
    } catch { /* Spotlight unavailable: standard folder scan is already complete */ }
    cachedApps = found;
    cachedAt = now;
  }
  return found;
}

const BROWSER_PREF = ['aside', 'safari', 'googlechrome', 'arc', 'bravebrowser', 'firefox', 'microsoftedge'];

export function resolveMacApp(query, catalog) {
  const raw = String(query || '').trim();
  const q = normalizeAppKey(raw);
  if (!q || !Array.isArray(catalog) || !catalog.length) return { status: 'none', candidates: [] };
  if (['browser', 'webbrowser', 'mybrowser', 'denbrowser'].includes(q)) {
    for (const pref of BROWSER_PREF) {
      const hit = catalog.find((app) => normalizeAppKey(app.name) === pref || normalizeAppKey(app.fallbackName) === pref);
      if (hit) return { status: 'exact', app: hit, candidates: [hit] };
    }
  }

  const scored = [];
  const rawCompact = raw.replace(/\.app$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  for (const app of catalog) {
    const names = [app.name, app.bundleName, app.fallbackName].filter(Boolean);
    const keys = [...new Set(names.map((n) => normalizeAppKey(n)).filter(Boolean))];
    const tokens = [...new Set(names.flatMap((n) => nameTokens(n)))];
    const bundleKey = String(app.bundleId || '').toLowerCase();
    let score = 0;
    if (bundleKey && bundleKey === raw.toLowerCase()) score = 100;
    else if (keys.includes(q)) score = 95;
    else if (rawCompact.length >= 3 && tokens.includes(rawCompact)) score = 90;
    else if (keys.some((k) => k.startsWith(q) && q.length >= 3)) score = 75;
    else if (keys.some((k) => q.startsWith(k) && k.length >= 3)) score = 70;
    else if (rawCompact.length >= 4 && tokens.some((tk) => tk.startsWith(rawCompact))) score = 68;
    else {
      const bestDist = Math.min(...keys.map((k) => levenshtein(q, k)));
      const maxDist = q.length >= 6 ? 2 : q.length >= 4 ? 1 : 0;
      if (bestDist > 0 && bestDist <= maxDist) {
        score = bestDist === 1 ? 65 : 55;
      }
    }
    if (score > 0) scored.push({ app, score });
  }

  if (!scored.length) return { status: 'none', candidates: [] };
  scored.sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name));

  const top = scored[0];
  const close = scored.filter((item) => top.score - item.score <= 10);
  if (top.score >= 90 && close.filter((item) => item.score === top.score).length === 1) {
    return { status: 'exact', app: top.app, candidates: [top.app] };
  }
  if (close.length === 1 && top.score >= 60) {
    return { status: 'exact', app: top.app, candidates: [top.app] };
  }
  return {
    status: 'ambiguous',
    candidates: close.slice(0, 5).map((item) => item.app),
  };
}
