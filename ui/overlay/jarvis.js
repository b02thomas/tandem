// The Tandem sphere on the overlay's LED grid, across all real agent states (idle, listen, think, execute, talk, done,
// alert). Two looks, picked in Settings → Orb: Mondlicht (the default; its light comes from ../sphere.js, shared with
// the workspace) and Living Aurora (latitude/longitude light currents). No cartoon emotes.
(() => {
  const R = window.Jarvis, S = window.TandemSphere;
  // The sphere's look (S.options), set from the saved settings by host.js.
  R.sphere = S?.options() ?? null;
  // lightTheme: over light windows the lit side is drawn darkest, or it would fade into them (10-dither.js).
  R.lightTheme = false;
  R.setSphere = (saved) => { if (S) R.sphere = S.options(saved); R.lightTheme = saved?.theme === 'light'; };
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const sphere = (n) => Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
  const DOTS = { default: sphere(480), small: sphere(240) };

  const normState = (st) => {
    const m = st.mode;
    if (m === 'alert' || m === 'error' || m === 'concerned' || st.act === 'upset') return 'alert';
    if (m === 'execute' || m === 'executing') return 'execute';
    if (m === 'done' || st.act === 'hype' || st.act === 'wave') return 'done';
    if (m === 'talk' || m === 'speaking') return 'talk';
    if (m === 'listen' || m === 'listening') return 'listen';
    if (m === 'think' || m === 'thinking') return 'think';
    return 'idle';
  };

  R.jarvis = {
    level(st) {
      const t = st.t;
      if (st.mode === 'talk' && st.voice != null) return clamp(0.3 + st.voice * 0.9, 0, 1);
      if (st.mode === 'talk') return clamp(0.45 + 0.35 * Math.abs(Math.sin(t * 10.5)) * Math.abs(Math.sin(t * 2.7 + 1)), 0, 1);
      if (st.mode === 'listen') return clamp(st.heard ?? 0.35 + 0.3 * Math.abs(Math.sin(t * 4.1)), 0, 1);
      if (st.mode === 'think' || st.mode === 'execute') return 0.3;
      return 0.12 + 0.04 * Math.sin(t * 1.4);
    },

    // Mondlicht: the lit side turns to where it looks (or wanders), the far side stays a faint outline.
    moon(k, cx, cy, rad, st) {
      const { put, L, th } = k, o = R.sphere, mode = normState(st), dt = o.reduced ? 0 : (st.dt ?? 0.016) * o.tempo;
      st.moonT = (st.moonT ?? 1) + dt;
      st.spin = (st.spin ?? 0) + (mode === 'think' ? 0.7 : mode === 'execute' ? 0.5 : st.sleepy > 0.5 ? 0.08 : 0.2) * dt;
      const gaze = st.look && Math.hypot(st.look[0], st.look[1]) > 0.15 ? st.look : null;
      const to = gaze ?? (o.reduced ? [-0.5, -0.45] : S.drift(st.moonT)), ease = o.reduced ? 1 : 1 - Math.exp(-(st.dt ?? 0.016) * 4);
      st.moon = (st.moon ?? to).map((v, i) => v + (to[i] - v) * ease);
      const light = S.moonLight(st.moon), turn = S.turn(st.spin), swell = mode === 'talk' || mode === 'listen' ? this.level(st) * 0.07 : 0;
      for (const p of S.points(Math.round((rad < 9 ? 260 : 620) * o.density))) {
        const q = turn(p), [lit, v] = S.moonAt(q, p, light, mode, st.moonT), r = rad * (1 + swell * lit);
        const x = cx + q[0] * r, y = cy + q[1] * r, d = th(Math.round(x), Math.round(y));
        // Behind, and on the dark side: only some cells, or the grid would close into a flat disc.
        if (q[2] < 0 ? d < 0.72 : lit < 0.06 && d < 0.35) continue;
        const level = clamp(Math.floor((q[2] < 0 ? 0 : v * o.glow) + 1 + d * 0.9), 1, L);
        put(x, y, k.light ? Math.min(L + 1 - level, L - 1) : level);
      }
    },

    body(k, cx, cy, rad, st) {
      if (R.sphere?.style === 'mond') return this.moon(k, cx, cy, rad, st);
      const { put, L, th } = k, t = st.t;
      const dots = rad < 9 ? DOTS.small : DOTS.default;
      const mode = normState(st);
      const v = this.level(st);
      const flowSpeed = mode === 'think' ? 2.4 : mode === 'talk' ? 3.5 : mode === 'execute' ? 2.0 : mode === 'listen' ? 1.8 : 0.7;
      const spinRate = mode === 'think' ? 0.9 : mode === 'execute' ? 0.65 : st.sleepy > 0.5 ? 0.1 : 0.25;
      st.spin = (st.spin ?? 0) + spinRate * (st.dt ?? 0.016);
      const yaw = st.spin + (st.look?.[0] || 0) * 0.35;
      const pitch = -0.35 + (st.look?.[1] || 0) * 0.2;
      const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);

      for (const p of dots) {
        let X = p[0] * cyw + p[2] * syw;
        let Z = -p[0] * syw + p[2] * cyw;
        const Y = p[1] * cp - Z * sp;
        Z = p[1] * sp + Z * cp;
        const phi = Math.atan2(Z, X);
        const dir = mode === 'listen' ? 1 : -1;
        const flow = Math.sin(phi * 2 + Y * 4.5 + dir * t * flowSpeed) * 0.5 + 0.5;
        const swell = mode === 'talk' ? 0.09 * flow * Math.max(0.35, v)
          : mode === 'listen' ? 0.05 * flow * Math.max(0.3, v)
          : mode === 'alert' ? 0.06 * Math.abs(Math.sin(t * 6.5))
          : 0.02 * flow;
        const r = rad * (1 + swell);
        const px = cx + X * r, py = cy + Y * r;
        if (Z < -0.15) { if (th(Math.floor(px), Math.floor(py)) < 0.5) put(px, py, 1); continue; }
        let lv = 1 + flow * (mode === 'idle' ? 1.55 : 2.65);
        if (mode === 'execute' && Math.abs(Y) < 0.26) lv += 1.2;
        if (mode === 'done') lv = 2 + 2 * (0.5 + 0.5 * Math.sin(t * 3.5));
        if (mode === 'alert') lv = 2 + 2 * Math.abs(Math.sin(t * 7));
        put(px, py, clamp(Math.round(lv), 1, L));
      }
    },

    // Cursor form: clean minimal HUD reticle with Living Aurora pulse (no legacy heart/dizzy).
    cursor(k, cx, cy, hx, hy, st) {
      const { put, L } = k, t = st.t, v = this.level(st);
      const mode = normState(st);
      const busy = mode !== 'idle';
      const spin = busy ? (st.spin = (st.spin ?? 0) + (mode === 'think' ? 2.1 : 0.85) * (st.dt ?? 0.016)) : (st.spin ?? 0);
      const r = 4.6 + (mode === 'talk' || mode === 'listen' ? v * 1.1 : 0);
      for (let i = 0; i < 64; i++) {
        if (((i + 4) % 16) < 3) continue;
        const a = (i / 64) * TAU + spin;
        put(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3);
      }
      put(cx, cy, L);
      if (busy) {
        put(cx + 1, cy, L - 1); put(cx - 1, cy, L - 1); put(cx, cy + 1, L - 1); put(cx, cy - 1, L - 1);
      }
      const dx = cx - hx, dy = cy - hy, n = Math.hypot(dx, dy) || 1;
      for (let i = 0; i <= 2; i++) put(hx + (dx / n) * i, hy + (dy / n) * i, i === 0 ? L : L - 1);
      if (mode === 'think' || mode === 'execute') {
        const a = t * 4.2;
        put(cx + Math.cos(a) * r, cy + Math.sin(a) * r, L);
      }
    },

    // Legacy Jarvis cartoon HUD read-outs (heart, bolt, anger, flame) intentionally retired.
    readout() {},
  };
})();
