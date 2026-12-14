// Tandem overlay card & speech-bubble surface: smooth Geist rounded glass cards, crisp 1 px hairline borders,
// soft elevation shadows and rounded pill actions (replaces the old stepped-pixel teal Jarvis chrome).
(() => {
  const R = window.Jarvis;
  if (!R || typeof document === 'undefined') return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const THEMES = {
    dark: {
      GLASS: 'rgba(14, 14, 18, 0.96)',
      BORDER: 'rgba(255, 255, 255, 0.16)',
      GLINT: 'rgba(255, 255, 255, 0.08)',
      TEXT: '#EDEDED',
      DIM: '#A1A1AA',
      HOT: '#FFFFFF',
      EDGE: 'rgba(9, 9, 11, 0.72)',
      CHIP_BG: 'rgba(24, 24, 28, 0.96)',
    },
    light: {
      GLASS: 'rgba(255, 255, 255, 0.97)',
      BORDER: 'rgba(0, 0, 0, 0.13)',
      GLINT: 'rgba(255, 255, 255, 0.7)',
      TEXT: '#171717',
      DIM: '#5F5F66',
      HOT: '#09090B',
      EDGE: 'rgba(255, 255, 255, 0.75)',
      CHIP_BG: 'rgba(244, 244, 245, 0.97)',
    },
  };

  let curTheme = 'dark';
  let curAccent = '#0070F3';
  const MONO = '"SF Mono", ui-monospace, "Martian Mono", "Jarvis Arabic", Menlo, monospace';
  const SANS = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif, "Martian Mono", "Jarvis Arabic"';
  const CORAL = '#EF4444', NOTE = '#F59E0B', MID = '#3B82F6', DEEP = '#1E3A8A';

  const hex = (h) => {
    const clean = String(h || '#0070F3').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) || 0);
  };
  const rgba = (h, a) => (String(h).startsWith('rgba') || String(h).startsWith('rgb') ? h : `rgba(${hex(h).join(',')},${a})`);
  const mix = (a, b, k) => `rgb(${hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * k)).join(',')})`;

  // Smooth rounded rectangle outline sampled cleanly (with optional smooth pointer tail), preserving the `stepped` API.
  function stepped(x, y, w, h, c = 12, tail = null) {
    const rad = Math.max(2, Math.min(c * 1.35, w / 2, h / 2));
    const r = x + w, b = y + h, ARC = 5;
    const arc = (cx, cy, a0, a1) => Array.from({ length: ARC + 1 }, (_, i) => {
      const a = a0 + ((a1 - a0) * i) / ARC;
      return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
    });
    const topPts = [...arc(x + rad, y + rad, Math.PI, Math.PI * 1.5)];
    const rightPts = [...arc(r - rad, y + rad, -Math.PI * 0.5, 0)];
    const botPts = [...arc(r - rad, b - rad, 0, Math.PI * 0.5)];
    const leftPts = [...arc(x + rad, b - rad, Math.PI * 0.5, Math.PI)];

    const tailPts = (sideName) => {
      if (!tail || tail.side !== sideName) return [];
      const SIDE = {
        top: [[x, y], [1, 0], [0, -1]],
        right: [[r, y], [0, 1], [1, 0]],
        bottom: [[r, b], [-1, 0], [0, 1]],
        left: [[x, b], [0, -1], [-1, 0]],
      }[sideName];
      if (!SIDE) return [];
      const [o, e, n] = SIDE, len = Math.abs(e[0]) ? w : h;
      const w0 = tail.w ?? 14;
      const along = clamp(Math.abs(e[0]) ? (tail.at - o[0]) * e[0] : (tail.at - o[1]) * e[1], rad + w0 / 2 + 2, len - rad - w0 / 2 - 2);
      const base = [o[0] + e[0] * along, o[1] + e[1] * along];
      const to = tail.to ?? [base[0] + n[0] * 11, base[1] + n[1] * 11];
      const depth = clamp((to[0] - base[0]) * n[0] + (to[1] - base[1]) * n[1], 5, tail.max ?? 13);
      const shift = clamp((to[0] - base[0]) * e[0] + (to[1] - base[1]) * e[1], -10, 10);
      const P = (a, d) => [base[0] + e[0] * a + n[0] * d, base[1] + e[1] * a + n[1] * d];
      return [P(-w0 / 2, 0), P(shift * 0.85 - 1.2, depth), P(shift * 0.85 + 1.2, depth), P(w0 / 2, 0)];
    };

    return [
      ...topPts, ...tailPts('top'),
      ...rightPts, ...tailPts('right'),
      ...botPts, ...tailPts('bottom'),
      ...leftPts, ...tailPts('left'),
    ];
  }

  const steppedPath = (x, y, w, h, c = 12, tail = null) => {
    const p = new Path2D();
    stepped(x, y, w, h, c, tail).forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    p.closePath();
    return p;
  };

  function chrome(c, x, y, w, h, o = {}) {
    const T = THEMES[curTheme];
    const path = o.path || steppedPath(x, y, w, h, o.corner ?? 12, o.tail);
    const customEdge = o.edge && o.edge !== '#78ffe2' ? o.edge : null;
    c.save();
    c.fillStyle = T.GLASS;
    c.shadowColor = curTheme === 'light' ? 'rgba(0,0,0,0.14)' : 'rgba(0,0,0,0.46)';
    c.shadowBlur = 22;
    c.shadowOffsetY = 8;
    c.fill(path);
    c.shadowBlur = 0;
    c.shadowOffsetY = 0;
    c.strokeStyle = customEdge ? rgba(customEdge, 0.55) : T.BORDER;
    c.lineWidth = 1;
    c.stroke(path);
    if (o.glint !== false && w > 28) {
      c.strokeStyle = T.GLINT;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 14, y + 1);
      c.lineTo(x + w - 14, y + 1);
      c.stroke();
    }
    c.restore();
  }

  const meas = document.createElement('canvas').getContext('2d');
  const textW = (s, font) => { meas.font = font; return meas.measureText(String(s ?? '')).width; };

  function typed(c, str, x, y, font, color, u = 1, o = {}) {
    str = String(str ?? '');
    c.save(); c.font = R.rtlFont ? R.rtlFont(str, font) : font; c.textBaseline = o.baseline || 'middle'; c.textAlign = 'left';
    const full = c.measureText(str).width, x0 = o.anchor === 'middle' ? x - full / 2 : o.anchor === 'end' ? x - full : x;
    const n = Math.floor(str.length * clamp(u, 0, 1));
    if (n >= str.length) { c.fillStyle = color; c.fillText(str, x0, y); }
    else if (n > 0) { const head = str.slice(0, Math.max(0, n - 2)); c.fillStyle = color; c.fillText(head, x0, y); c.fillStyle = THEMES[curTheme].HOT; c.fillText(str.slice(head.length, n), x0 + c.measureText(head).width, y); }
    c.restore();
    return full;
  }

  function wrapRows(str, w, font, max = Infinity) {
    meas.font = font;
    const fits = (t) => meas.measureText(t).width <= w, rows = [];
    for (const para of String(str ?? '').split('\n')) {
      let row = '';
      for (let wd of para.split(/\s+/).filter(Boolean)) {
        const tr = row ? `${row} ${wd}` : wd;
        if (fits(tr)) { row = tr; continue; }
        if (row) { rows.push(row); row = ''; }
        while (!fits(wd)) { let k = wd.length - 1; while (k > 1 && !fits(wd.slice(0, k))) k--; rows.push(wd.slice(0, k)); wd = wd.slice(k); }
        row = wd;
      }
      rows.push(row);
    }
    if (rows.length > max) {
      const rest = rows.splice(max), full = `${rows[max - 1]} ${rest.join(' ')}`;
      let last = full;
      while (last && !fits(`${last}…`)) last = last.slice(0, -1);
      const sp = last.lastIndexOf(' ');
      if (full[last.length] !== ' ' && sp > last.length * 0.6) last = last.slice(0, sp);
      rows[max - 1] = `${last.trimEnd()}…`;
    }
    return rows;
  }

  const ringPts = (cx, cy, r, seed = 0) => Array.from({ length: 34 }, (_, i) => {
    const a = -2.2 + (i / 30) * Math.PI * 2, k = 1 + 0.06 * Math.sin(i * 1.7 + seed) + (i > 28 ? 0.08 : 0);
    return [cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k];
  });

  function pen(c, pts, color, w = 2.2, u = 1) {
    const n = Math.max(2, Math.ceil(pts.length * clamp(u, 0, 1)));
    if (u <= 0) return;
    const path = new Path2D(); pts.slice(0, n).forEach((q, i) => (i ? path.lineTo(q[0], q[1]) : pMove(path, q[0], q[1])));
    c.save(); c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = THEMES[curTheme].EDGE; c.lineWidth = w + 2; c.stroke(path);
    c.shadowColor = rgba(color, 0.55); c.shadowBlur = 6; c.strokeStyle = color; c.lineWidth = w; c.stroke(path);
    c.restore();
  }
  const pMove = (path, x, y) => path.moveTo(x, y);

  const CHIP_F = `600 11.5px ${SANS}`;
  const chipW = (label) => Math.round(textW(label, CHIP_F) + 24);
  function chip(c, x, y, w, h, label, o = {}) {
    const T = THEMES[curTheme];
    c.save();
    if (o.focus) {
      c.strokeStyle = '#0070F3';
      c.lineWidth = 2;
      c.stroke(steppedPath(x - 2.5, y - 2.5, w + 5, h + 5, 8));
    }
    if (o.down) c.translate(0, 1);
    const face = steppedPath(x, y, w, h, 7);
    if (o.filled) {
      const fill = '#0070F3';
      c.fillStyle = o.hover ? mix(fill, '#ffffff', 0.14) : fill;
      c.shadowColor = 'rgba(0, 112, 243, 0.28)';
      c.shadowBlur = 10;
      c.shadowOffsetY = 2;
      c.fill(face);
      c.shadowBlur = 0;
    } else {
      c.fillStyle = o.hover ? (curTheme === 'light' ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.08)') : T.CHIP_BG;
      c.fill(face);
      c.strokeStyle = T.BORDER;
      c.lineWidth = 1;
      c.stroke(face);
    }
    c.font = CHIP_F;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = o.filled ? '#FFFFFF' : T.TEXT;
    c.fillText(String(label ?? ''), x + w / 2, y + h / 2 + 0.5);
    c.restore();
  }

  const api = {
    get ACC() { return curAccent; },
    get HOT() { return THEMES[curTheme].HOT; },
    MID, DEEP,
    get EDGE() { return THEMES[curTheme].EDGE; },
    get GLASS() { return THEMES[curTheme].GLASS; },
    get TEXT() { return THEMES[curTheme].TEXT; },
    get DIM() { return THEMES[curTheme].DIM; },
    CORAL, NOTE, MONO, SANS,
    setTheme(t) { curTheme = t === 'light' ? 'light' : 'dark'; },
    setAccent(a) { if (typeof a === 'string' && a.startsWith('#')) curAccent = a; },
    rgba, stepped, steppedPath, chrome, textW, typed, wrapRows, ringPts, pen, chip, chipW, CHIP_H: 25,
  };
  R.glass = api;
})();
