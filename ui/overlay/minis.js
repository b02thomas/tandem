// The mini agent: a small smooth sphere (../sphere.js) in the agent's own colour, drawn on a small canvas in the poses
// of a background agent's life: hatch, fly, work, wait, done, fail, stop. Also the pixel-art file icons of the "made"
// shelf and fileKind.
// API: Jarvis.minis.draw(ctx, { size, dpr, pose, t, time, vx, vy, squash, reduce, id }), .icon(kind),
//      .fileKind(name, dir), .KINDS
(() => {
  const R = window.Jarvis;

  // ---------- which icon a file gets ----------
  const EXT = {
    doc: 'txt md markdown rtf doc docx odt pages', pdf: 'pdf', web: 'html htm', image: 'png jpg jpeg gif webp svg bmp tif tiff heic ico avif',
    sheet: 'csv tsv xls xlsx ods numbers', slides: 'ppt pptx key odp',
    code: 'js mjs cjs ts tsx jsx py rb go rs java c cc cpp h hpp cs css scss json yml yaml toml sh bash zsh swift kt php sql xml lua',
    model: 'stl obj glb gltf fbx 3mf usdz ply blend', audio: 'mp3 wav m4a aac flac ogg opus aiff aif', video: 'mp4 mov webm mkv avi m4v',
    archive: 'zip tar gz tgz bz2 xz 7z rar dmg',
  };
  const BY_EXT = new Map(Object.entries(EXT).flatMap(([k, list]) => list.split(' ').map((e) => [e, k])));
  const KINDS = ['folder', 'doc', 'pdf', 'web', 'image', 'sheet', 'slides', 'code', 'model', 'audio', 'video', 'archive', 'other'];
  const fileKind = (name, dir = false) => {
    const n = String(name ?? '');
    if (dir || n.endsWith('/')) return 'folder';
    const m = /\.([a-z0-9]+)$/i.exec(n);
    return (m && BY_EXT.get(m[1].toLowerCase())) || 'other';
  };

  // ---------- pixel-art file icons: 12x12 grids in the teal family ----------
  const INK = { k: '#051214', d: '#0e5c60', m: '#28c4b8', a: '#78ffe2', h: '#e6fffa' };
  const blank = () => Array.from({ length: 12 }, () => Array(12).fill('.'));
  const put = (g, cells, ch) => { for (const [r, c] of cells) if (g[r]?.[c] != null) g[r][c] = ch; };
  const row = (g, r, c0, c1, ch) => { for (let c = c0; c <= c1; c++) g[r][c] = ch; };
  const box = (g, r0, c0, r1, c1, fill) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c] = r === r0 || r === r1 || c === c0 || c === c1 ? 'a' : fill;
  };
  // A page with its corner folded over.
  const PAGE = ['.aaaaaaa....', '.adddddaa...', '.adddddama..', '.adddddaaaa.', ...Array(7).fill('.adddddddda.'), '.aaaaaaaaaa.'];
  const page = () => PAGE.map((r) => r.split(''));
  const GRIDS = {
    doc: () => { const g = page(); row(g, 2, 2, 5, 'h'); row(g, 5, 2, 8, 'm'); row(g, 7, 2, 9, 'm'); row(g, 9, 2, 6, 'm'); return g; },
    pdf: () => { const g = page(); row(g, 2, 2, 5, 'h'); row(g, 5, 2, 8, 'm'); for (let r = 7; r <= 9; r++) row(g, r, 2, 9, 'a'); put(g, [[8, 3], [8, 5], [8, 7]], 'k'); return g; },
    sheet: () => { const g = page(); row(g, 4, 2, 9, 'a'); for (const r of [6, 8]) row(g, r, 2, 9, 'm'); for (let r = 5; r <= 10; r++) put(g, [[r, 4], [r, 7]], 'm'); return g; },
    code: () => { const g = page(); put(g, [[6, 3], [7, 2], [8, 3], [6, 8], [7, 9], [8, 8], [5, 6], [6, 6], [7, 5], [8, 5], [9, 4]], 'h'); return g; },
    audio: () => { const g = page(); put(g, [[4, 7], [5, 7], [6, 7], [7, 7], [8, 7], [4, 8], [5, 9], [8, 5], [8, 6], [9, 4], [9, 5], [9, 6]], 'h'); return g; },
    video: () => { const g = page(); put(g, [[5, 4], [6, 4], [6, 5], [7, 4], [7, 5], [7, 6], [8, 4], [8, 5], [9, 4]], 'h'); return g; },
    archive: () => { const g = page(); for (let r = 1; r <= 7; r++) put(g, [[r, r % 2 ? 5 : 6]], 'h'); for (const r of [8, 9]) row(g, r, 5, 6, 'a'); return g; },
    other: () => { const g = page(); row(g, 5, 2, 8, 'm'); row(g, 7, 2, 7, 'm'); return g; },
    folder: () => { const g = blank(); box(g, 2, 0, 10, 11, 'd'); row(g, 1, 1, 4, 'a'); row(g, 4, 1, 10, 'm'); return g; },
    web: () => {
      const g = blank(); box(g, 1, 0, 10, 11, 'd'); row(g, 2, 1, 10, 'a'); put(g, [[2, 2], [2, 4], [2, 6]], 'k');
      put(g, [[4, 5], [4, 6], [5, 4], [5, 7], [6, 3], [6, 4], [6, 5], [6, 6], [6, 7], [6, 8], [7, 4], [7, 7], [8, 5], [8, 6]], 'h');
      put(g, [[5, 5], [5, 6], [7, 5], [7, 6]], 'm'); return g;
    },
    image: () => {
      const g = blank(); box(g, 1, 0, 10, 11, 'd'); put(g, [[3, 8], [3, 9], [4, 8], [4, 9]], 'h');
      put(g, [[5, 4], [6, 3], [6, 4], [6, 5], [6, 8]], 'a'); row(g, 7, 2, 6, 'm'); row(g, 7, 7, 9, 'm'); row(g, 8, 1, 10, 'm'); row(g, 9, 1, 10, 'm'); return g;
    },
    slides: () => {
      const g = blank(); box(g, 1, 0, 8, 11, 'd'); put(g, [[6, 2], [7, 2], [5, 4], [6, 4], [7, 4], [6, 8], [7, 8], [5, 8]], 'm');
      put(g, [[3, 6], [4, 6], [5, 6], [6, 6], [7, 6]], 'h'); row(g, 9, 5, 6, 'a'); row(g, 10, 3, 8, 'a'); return g;
    },
    model: () => ['............', '.....hh.....', '...hhhhhh...', '.hhhhhhhhhh.', '.aahhhhhhmm.', '.aaaahhmmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '.aaaaammmmm.', '...aaammm...', '.....am.....'].map((r) => r.split('')),
  };
  const icons = new Map();
  // An inline SVG, one rect per lit cell (crisp at any scale). Decorative: the tile's button carries the name.
  const icon = (kind) => {
    if (icons.has(kind)) return icons.get(kind);
    const g = (GRIDS[kind] ?? GRIDS.other)();
    let rects = '';
    g.forEach((r, y) => r.forEach((ch, x) => { if (INK[ch]) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${INK[ch]}"/>`; }));
    const svg = `<svg viewBox="0 0 12 12" width="36" height="36" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`;
    icons.set(kind, svg);
    return svg;
  };

  // ---------- the mini agent ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
  const STATES = { hatch: 'think', fly: 'execute', work: 'execute', wait: 'ask', done: 'done', fail: 'alert', stop: 'idle' };
  // Each agent keeps one colour, never the owner's: that one is Tandem itself.
  const colour = (id) => {
    const own = R.sphere?.palette ?? 'amber', others = Object.keys(window.TandemSphere.PALETTES).filter((k) => k !== own);
    let h = 0;
    for (const c of String(id ?? '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return id == null ? own : others[h % others.length];
  };
  // One living sphere per canvas it's shown on, gone with that canvas.
  const spheres = new WeakMap();
  const sphereOf = (cv) => {
    let s = spheres.get(cv);
    if (!s) spheres.set(cv, s = { sphere: new window.TandemSphere.Sphere(document.createElement('canvas')), time: null });
    return s;
  };

  /** Draws one frame of a mini on a canvas of size x size CSS px. t: seconds in this pose; time: a shared clock; id: whose it is. */
  function draw(ctx, { size = 32, dpr = 1, pose = 'work', t = 0, time = 0, vx = 0, vy = 0, squash = 0, reduce = false, id = null } = {}) {
    const G = R.glass, m = sphereOf(ctx.canvas), dt = m.time == null ? 0 : clamp(time - m.time, 0, 0.1), sp = Math.hypot(vx, vy);
    let scale = 1, alpha = 1;
    if (pose === 'hatch') { const u = reduce ? 1 : ease(t / 0.6); scale = 0.35 + 0.5 * u; alpha = u; }
    else if (pose === 'stop') { const u = reduce ? 1 : clamp(t / 0.45, 0, 1); scale = 1 - 0.4 * ease(u); alpha = 1 - u; }
    else if (pose === 'fly') scale = 1 - Math.abs(squash) * 0.2;
    else if ((pose === 'done' || pose === 'fail') && !reduce) scale = 0.86 + 0.14 * ease(t / 0.3);
    m.time = time;
    m.sphere.draw(dt, {
      size, state: STATES[pose] ?? 'idle', theme: R.lightTheme ? 'light' : 'dark', look: sp > 1 ? [vx / sp, vy / sp] : null,
      opts: { ...(R.sphere ?? window.TandemSphere.options()), palette: colour(id), ...(reduce && { reduced: true }) },
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = alpha;
    const w = size * scale;
    ctx.drawImage(m.sphere.canvas, (size - w) / 2, (size - w) / 2, w, w);
    ctx.globalAlpha = 1;
    if (!G) return;
    // The same marks as on the desktop (agent-cards.js): a tick or a cross in the top right corner.
    if (pose === 'done') G.pen(ctx, [[size - 10, 6], [size - 7.5, 8.5], [size - 3, 2.5]], G.HOT, 2, reduce ? 1 : clamp((t - 0.2) / 0.3, 0, 1));
    if (pose === 'fail') { G.pen(ctx, [[size - 9, 2.5], [size - 3, 8.5]], G.CORAL, 2, reduce ? 1 : clamp(t / 0.15, 0, 1)); G.pen(ctx, [[size - 3, 2.5], [size - 9, 8.5]], G.CORAL, 2, reduce ? 1 : clamp((t - 0.1) / 0.15, 0, 1)); }
  }

  R.minis = { draw, icon, fileKind, KINDS };
})();
