// The Tandem sphere: one renderer for the workspace (imported by core.js) and the desktop overlay (desktop.html loads
// it as a plain script), so it is a classic script that only sets globalThis.TandemSphere and touches no DOM on load.
// "mond" (Mondlicht) is the default look: one side in the light, turning towards what Tandem is working on.
(() => {
  const { sin, cos, max, min, pow, sqrt, hypot, exp, PI, round, floor } = Math;
  const TAU = PI * 2;
  const clamp = (v, a = 0, b = 1) => max(a, min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };

  // Four stops from the dark side to the light. On light surfaces the lit side is the darkest one, so the sphere
  // carries on white. Amber on dark is moonlight: a muted bronze that ends in warm ivory, never a bright yellow.
  const PALETTES = {
    amber: { dark: [[74, 54, 34], [150, 112, 66], [206, 172, 122], [240, 226, 202]], light: [[250, 204, 130], [240, 150, 20], [205, 105, 6], [133, 60, 12]] },
    blue: { dark: [[30, 58, 138], [59, 130, 246], [125, 211, 252], [224, 242, 254]], light: [[178, 208, 252], [66, 135, 246], [34, 92, 225], [28, 52, 130]] },
    emerald: { dark: [[6, 95, 70], [16, 185, 129], [110, 231, 183], [209, 250, 229]], light: [[150, 225, 195], [18, 175, 124], [5, 135, 96], [6, 74, 56]] },
    mono: { dark: [[82, 82, 91], [161, 161, 170], [228, 228, 231], [255, 255, 255]], light: [[205, 205, 210], [128, 128, 136], [70, 70, 78], [15, 15, 18]] },
  };
  const ALERT = { dark: [[127, 29, 29], [239, 68, 68], [252, 165, 165], [254, 226, 226]], light: [[252, 185, 185], [239, 68, 68], [205, 32, 32], [120, 24, 24]] };
  const ACCENTS = {
    amber: { dark: '#F59E0B', light: '#D97706' },
    blue: { dark: '#3B82F6', light: '#2563EB' },
    emerald: { dark: '#10B981', light: '#059669' },
    mono: { dark: '#E4E4E7', light: '#3F3F46' },
  };
  const STYLES = ['mond', 'aurora'];
  // Each style's own look, before the saved preferences: how many points and how much light, [small, large] spheres.
  const LOOK = {
    mond: { density: [1.6, 3.6], tempo: 0.7, glow: { dark: [1.05, 1.3], light: [1.25, 1.25] } },
    aurora: { density: [1, 1], tempo: 1, glow: { dark: [1, 1], light: [1, 1] } },
  };
  // The saved preferences (Settings → Orb), as factors. Unknown values fall back to the middle one.
  const DENSITY = { low: 0.65, normal: 1, high: 1.45 };
  const TEMPO = { calm: 0.6, normal: 1, lively: 1.5 };
  const GLOW = { soft: 0.8, normal: 1, strong: 1.2 };
  const pick = (table, key) => (Object.hasOwn(table, key ?? '') ? table[key] : table.normal);
  const systemReduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** The renderer's options from saved settings; anything missing or unknown gives today's default. */
  const options = (s = {}) => ({
    style: STYLES.includes(s.orbStyle) ? s.orbStyle : 'mond',
    palette: Object.hasOwn(PALETTES, s.orbTheme ?? '') ? s.orbTheme : 'amber',
    density: pick(DENSITY, s.orbDensity),
    tempo: pick(TEMPO, s.orbTempo),
    glow: pick(GLOW, s.orbGlow),
    reduced: s.orbMotion === 'reduced' || systemReduced(),
  });

  // Points on a golden spiral.
  const clouds = new Map();
  const points = (n) => {
    let out = clouds.get(n);
    if (!out) {
      const g = PI * (3 - sqrt(5));
      out = Array.from({ length: n }, (_, i) => { const y = 1 - 2 * (i + 0.5) / n, r = sqrt(1 - y * y), a = g * i; return [cos(a) * r, y, sin(a) * r]; });
      clouds.set(n, out);
    }
    return out;
  };
  const ramps = new Map();
  // The palette's 49 shades. alert: how far it has turned to the alert's red (0…1).
  const ramp = (palette, light, alert = 0) => {
    const side = light ? 'light' : 'dark', key = `${palette}|${side}|${round(alert * 12)}`;
    let r = ramps.get(key);
    if (!r) {
      const pal = PALETTES[palette][side].map((stop, i) => stop.map((x, j) => lerp(x, ALERT[side][i][j], round(alert * 12) / 12)));
      r = Array.from({ length: 49 }, (_, i) => {
        const v = i / 16, a = pal[min(2, floor(v))], b = pal[min(3, floor(v) + 1)], k = v >= 3 ? 1 : v % 1;
        return a.map((x, j) => round(lerp(x, b[j], k)));
      });
      ramps.set(key, r);
    }
    return r;
  };

  const css = (c) => `rgb(${c.join(',')})`;

  // Paints dots into a picture of n × n pixels: with thousands of points far cheaper than a canvas path for each.
  class Dots {
    constructor(n) { this.n = n; this.sum = new Float32Array(n * n * 4); this.image = new ImageData(n, n); }
    clear() { this.sum.fill(0); }
    /** One soft-edged dot over what is there. c: [r, g, b], a: opacity. */
    add(x, y, r, c, a) {
      const { n, sum } = this, reach = r + 0.5;
      // The edge fades over one pixel; this keeps a dot smaller than a pixel as faint as its area.
      const full = a * (r >= 0.5 ? r * r / (r * r + 1 / 12) : 3 * r * r / reach ** 3);
      const x1 = min(n - 1, floor(x + reach)), y1 = min(n - 1, floor(y + reach)), x0 = max(0, floor(x - reach));
      for (let j = max(0, floor(y - reach)); j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const dx = i + 0.5 - x, dy = j + 0.5 - y, d = reach - sqrt(dx * dx + dy * dy);
        if (d <= 0) continue;
        const k = d < 1 ? full * d : full, o = (j * n + i) * 4, rest = 1 - k;
        sum[o] = sum[o] * rest + c[0] * k; sum[o + 1] = sum[o + 1] * rest + c[1] * k; sum[o + 2] = sum[o + 2] * rest + c[2] * k; sum[o + 3] = sum[o + 3] * rest + k;
      }
    }
    show(g) {
      const { sum, image } = this, out = image.data;
      for (let o = 0; o < sum.length; o += 4) {
        const a = sum[o + 3];
        out[o + 3] = a * 255;
        if (a > 0) { out[o] = sum[o] / a; out[o + 1] = sum[o + 1] / a; out[o + 2] = sum[o + 2] / a; }
      }
      g.putImageData(image, 0, 0);
    }
  }

  // Per state: how fast the light flows, how fast it turns, how far it swells, and how much of each is in it: the voice,
  // a steady brightening (done), a slow pulse (waiting for you), a quicker one (trouble). They ease into each other.
  const MOTION = {
    idle: [0.7, 0.2, 0.02, 0, 0, 0, 0], listen: [1.6, 0.22, 0.05, 1, 0, 0, 0], think: [2.2, 0.7, 0.03, 0, 0, 0, 0], execute: [1.9, 0.5, 0.03, 0, 0, 0, 0],
    talk: [2.6, 0.24, 0.08, 1, 0, 0, 0], ask: [0.7, 0.08, 0.03, 0, 0, 1, 0], done: [0.9, 0.24, 0.02, 0, 1, 0, 0], alert: [1, 0.1, 0.04, 0, 0, 0, 1],
  };
  const BLEND = 8; // one state is 96 % gone after 0.4 s
  // A slow folding field: the moon's faint, uneven patches.
  const fold = (x, y, z, t) => (sin(x * 1.9 + t * 0.7 + 1.4 * sin(y * 1.6 - t * 0.4)) + sin(y * 2.3 - t * 0.5 + 1.3 * sin(z * 1.8 + t * 0.3)) + sin(z * 2.1 + t * 0.6 + 1.2 * sin(x * 2 + t * 0.5))) / 3;
  const field = (x, y, z, t) => fold(x, y, z, t) * 0.72 + fold(x * 2.1 + 3, y * 2.1, z * 2.1 - 5, t * 1.4) * 0.28;
  // The patches belong to the surface, so they are worked out once per point.
  const patches = new WeakMap();
  const patch = (o) => { let v = patches.get(o); if (v === undefined) patches.set(o, v = max(0, field(o[0] * 1.7, o[1] * 1.7, o[2] * 1.7, 3))); return v; };

  /** Where the moonlight comes from, for a look direction [x, y] (each about -1…1). */
  const moonLight = (look) => { const l = [look[0] * 1.5, look[1] * 1.5, 0.32], m = hypot(...l) || 1; return l.map((v) => v / m); };
  const slow = (t) => 0.5 + 0.5 * sin(t * 2.4), quick = (t) => 0.5 + 0.5 * sin(t * 3.4);
  /** How lit a turned point p is (0…1), and its brightness on the palette's 0…3 scale. o: the same point unturned. */
  const moonAt = (p, o, light, extra) => {
    const lit = smooth(-0.18, 0.95, p[0] * light[0] + p[1] * light[1] + p[2] * light[2]);
    return [lit, 0.1 + lit * 2.75 - patch(o) * lit * 0.9 + extra];
  };
  /** Without a real voice level: words that only appear on screen get syllables in breaths, not one fixed sine.
   *  Listening stays quiet, so a microphone that sends nothing never looks as if it heard something. */
  const voiceLevel = (state, t) => (state === 'talk' ? 0.3 + 0.7 * pow(0.5 + 0.5 * sin(t * 6.3 + 1.7 * sin(t * 2.3)), 1.4) * (0.65 + 0.35 * sin(t * 1.1))
    : state === 'listen' ? 0.12 : 0.3);
  /** The light wanders slowly while there is nothing to turn to. */
  const drift = (t) => [cos(t * 0.5) * 0.7, sin(t * 0.63) * 0.55];
  const turn = (spin, pitch = -0.35) => {
    const cy = cos(spin), sy = sin(spin), cp = cos(pitch), sp = sin(pitch);
    return (p) => { const x = p[0] * cy + p[2] * sy, z = -p[0] * sy + p[2] * cy; return [x, p[1] * cp - z * sp, p[1] * sp + z * cp]; };
  };

  const DRAW = {
    mond(e) {
      const light = moonLight(e.look), swell = e.voice * e.level * 0.06, extra = 0.4 * (e.done + e.ask * slow(e.t) + e.alert * quick(e.t));
      e.each(560, 180, (p, o) => { const [lit, v] = moonAt(p, o, light, extra); e.put(p, v, 0.97 + swell * lit, 0.24 + lit * 0.76, 0.86 + lit * 0.2); });
    },
    aurora(e) {
      const dir = e.state === 'listen' ? 1 : -1;
      e.each(520, 170, (p) => {
        const f = 0.5 + 0.5 * sin(Math.atan2(p[2], p[0]) * 2 + p[1] * 4.5 + dir * e.flow);
        const v = (0.55 + f * 2.1) * (1 - 0.3 * e.alert) + e.done * 0.7 * (0.5 + 0.5 * sin(e.t * 2.2 - p[1] * 2)) + e.ask * 0.45 * slow(e.t) + e.alert * 0.8 * quick(e.t);
        e.put(p, v, 1 + e.amp * f * (e.level + 0.4), 1, 1);
      });
    },
  };

  // One frame's shared part: turns the points, back ones first, and places each dot with a little perspective.
  function frame({ state, theme, t, flow, motion, level, look, spin, px, dpr, small, opts, dot }) {
    const [, , amp, voice, done, ask, alert] = motion, light = theme === 'light', c = px / 2, R = px * (small ? 0.43 : 0.4), rot = turn(spin);
    const dr = max(0.6 * dpr, px / (small ? 43 : 118)) / sqrt(opts.density);
    // Small spheres have few dots: lift them, or they fade into the surface.
    const up = small ? (light ? 0.75 : 0.45) : light ? 0.2 : 0;
    const e = {
      state, t, flow, amp, voice, done, ask, alert, level, look,
      each(big, few, fn) {
        const P = points(round((small ? few : big) * opts.density)), front = [];
        for (const o of P) { const p = rot(o); if (p[2] < 0) fn(p, o); else front.push(p, o); }
        for (let i = 0; i < front.length; i += 2) fn(front[i], front[i + 1]);
      },
      put(p, v, k, a, s) {
        const z = p[2], q = 2.5 / (2.5 - z * 0.45), r = R * k * q * 0.94;
        const shade = max(0, (v + up + z * 0.45 - (z < 0 ? 0.25 : 0)) * opts.glow);
        const alpha = (small ? a + (1 - a) * 0.4 : a) * (z < 0 ? 0.5 + z * 0.34 : small ? 0.86 + 0.14 * z : 0.72 + 0.28 * z);
        dot(c + p[0] * r, c + p[1] * r, dr * s * q * (0.86 + z * 0.24), clamp(round(shade * 16), 0, 48), clamp(alpha));
      },
    };
    DRAW[opts.style](e);
  }
  const SMALL = 46; // CSS px: below this the sphere is drawn with fewer, bigger dots
  /** The saved preferences on top of the style's own look, for a sphere of this size. */
  const dressed = (opts, size, theme) => {
    const own = LOOK[opts.style], i = size < SMALL ? 0 : 1;
    return { ...opts, density: opts.density * own.density[i], tempo: opts.tempo * own.tempo, glow: opts.glow * own.glow[theme === 'light' ? 'light' : 'dark'][i] };
  };

  /** A living sphere on a canvas. draw(dt, {...}) paints one frame; dt in seconds. */
  class Sphere {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d');
      this.m = [...MOTION.idle]; this.spin = 0.6; this.flow = 2; this.t = 1; this.level = 0.3; this.look = [0.2, 0.1];
    }
    /** size: CSS px. level: the real voice level (0…1), if there is one. look: what to turn to. left: 0…1 draws a countdown ring. */
    draw(dt, { size, state = 'idle', theme = 'dark', opts: saved = options(), level = null, look = null, left = null, scale = 1 }) {
      const opts = dressed(saved, size, theme), still = opts.reduced, D = min(3, (globalThis.devicePixelRatio || 1) * scale), px = max(16, round(size * D)), g = this.ctx;
      if (this.canvas.width !== px) this.canvas.width = this.canvas.height = px;
      const step = still ? 0 : dt * opts.tempo, target = MOTION[state] ?? MOTION.idle, ease = (rate) => (still ? 1 : 1 - exp(-dt * rate));
      for (let i = 0; i < target.length; i++) this.m[i] = lerp(this.m[i], target[i], ease(BLEND));
      this.t += step; this.flow += this.m[0] * step; this.spin += this.m[1] * step;
      this.level = lerp(this.level, still ? 0.5 : level ?? voiceLevel(state, this.t), ease(14));
      const to = look ?? (still ? [-0.5, -0.45] : drift(this.t));
      for (let i = 0; i < 2; i++) this.look[i] = lerp(this.look[i], to[i], ease(6));
      const colors = ramp(opts.palette, theme === 'light', this.m[6]);
      if (this.dots?.n !== px) this.dots = new Dots(px);
      this.dots.clear();
      frame({
        state, theme, t: this.t, flow: this.flow, motion: this.m, level: this.level, look: this.look, spin: this.spin, px, dpr: D, small: size < SMALL, opts,
        dot: (x, y, r, v, a) => this.dots.add(x, y, r, colors[v], a),
      });
      this.dots.show(g);
      if (left != null) {
        const w = max(1.3 * D, px * 0.026);
        g.strokeStyle = css(colors[theme === 'light' ? 28 : 24]); g.lineWidth = w; g.lineCap = 'round';
        g.beginPath(); g.arc(px / 2, px / 2, px / 2 - w * 0.7, -PI / 2, -PI / 2 + TAU * clamp(left)); g.stroke();
      }
    }
  }

  // A still sphere for lists, avatars and swatches. The same few combinations come up again and again.
  const drawn = new Map();
  function svg(size, { theme = 'dark', opts: saved = options() } = {}) {
    const opts = dressed(saved, size, theme), key = [size < SMALL, theme, opts.style, opts.palette, opts.density, opts.glow].join('|');
    let dots = drawn.get(key);
    if (!dots) {
      const colors = ramp(opts.palette, theme === 'light'), out = [];
      frame({
        state: 'idle', theme, t: 1, flow: 2, motion: MOTION.idle, level: 0.3, look: [-0.5, -0.45], spin: 0.6, px: 100, dpr: 1, small: size < SMALL, opts: { ...opts, density: opts.density * (size < SMALL ? 0.7 : 0.2) }, // each dot is an element here
        dot: (x, y, r, v, a) => out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${css(colors[v])}" opacity="${a.toFixed(2)}"/>`),
      });
      drawn.set(key, dots = out.join(''));
    }
    return `<svg class="sphere" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><g class="spin">${dots}</g></svg>`;
  }

  globalThis.TandemSphere = { PALETTES, ACCENTS, STYLES, DENSITY, TEMPO, GLOW, options, points, moonLight, moonAt, voiceLevel, drift, turn, Sphere, svg };
})();
