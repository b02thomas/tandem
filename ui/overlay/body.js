// Tandem on the desktop: the one smooth sphere (../sphere.js) on a small round surface, so it reads over any window.
// It owns where the sphere is, how it comes and goes, its size and what state it shows; the speech bubbles, the pen and
// following the cursor (agent.js) plug in and only say what's going on: pose() → { mode, heard, ox, oy }.
(() => {
  const R = window.Jarvis, S = window.TandemSphere;
  const { clamp, lerp } = R;

  // The owner's sphere (Settings → Orb) for everything drawn on the desktop. lightTheme: the light surface.
  R.sphere = S.options();
  R.lightTheme = false;
  // Status words in the app's language (German unless it's set to English, like the workspace).
  R.t = (de, en) => (R.lang === 'en' ? en : de);
  R.setSphere = (saved = {}) => {
    R.lang = saved['ui.lang'];
    R.sphere = S.options(saved);
    R.lightTheme = saved.theme === 'light';
    const accent = S.ACCENTS[R.sphere.palette][R.lightTheme ? 'light' : 'dark'];
    R.glass?.setAccent?.(accent);
    document.documentElement.style.setProperty('--tandem-orb', accent);
  };
  R.setOrbSize = (size) => {
    const s = String(size || '').trim().toLowerCase();
    for (const t of R.tiles ?? []) t.creature?.setForm?.(s === 'compact' ? 'small' : s);
  };

  const FORMS = ['default', 'small', 'cursor'];
  // Acting something out (a greeting, a reminder, a failure) is a state of the sphere for a moment.
  const ACTS = { wave: 'done', hype: 'done', motivate: 'done', remind: 'ask', upset: 'alert' };
  const ACT_SECS = 2.4;
  const IN = 0.3, OUT = 0.22, DROP = 0.46, MORPH = 0.26, BLINK = 0.13;
  // Of its surface: the sphere fills most of it (sphere.js draws its ball at 0.4 of the canvas, 0.43 when small).
  const SURFACE = 1.2, SHADOW = 18;
  const TIP = [22, 26]; // the pen's arrow tip, up and left of the sphere's centre
  const ARROW = new Path2D('M0 0v15.2l4.1-3.8 2.7 6.2 2.8-1.2-2.7-6.1h5.6z');
  const easeOut = (u) => 1 - (1 - clamp(u, 0, 1)) ** 3;

  const create = (env) => {
    const sfx = (n) => R.sfx?.play(n);
    const m = new R.Mover(env, { speed: 80, accel: 2.4 }), face = new R.Face(), sq = new R.Spring(170, 8);
    const canvas = document.createElement('canvas'), sphere = new S.Sphere(canvas);
    let form = 'default', userForm = form, radius = 34, P = 4, last = env;
    let pose = null, act = null, morphing = null, hop = null, flung = false;
    let since = 1, tick = 0, drawnAs = '', ready = false, disc = null;
    // 'shown' | 'hidden' | 'in' (entering, u 0…1) | 'out' (leaving)
    const pres = { state: 'shown', u: 1, drop: false };

    const measure = () => {
      const unit = R.unit(last);
      P = 4 * Math.max(1, Math.round((unit / 110) * 1.3 / 4)); // the text grid of the bubbles
      radius = form === 'cursor' ? 14 : clamp(unit * 0.1, 24, 72) * (form === 'small' ? 0.6 : 1);
      m.radius = radius * SURFACE;
    };
    const settle = () => { const r = morphing?.res; morphing = null; r?.(); };
    const swap = (to) => { form = to; measure(); drawnAs = ''; };
    const morph = (to) => new Promise((res) => {
      settle();
      const f = FORMS.includes(to) ? to : 'default', was = radius;
      if (f === form) { res(); return; }
      swap(f);
      if (last.reduced || pres.state !== 'shown') { res(); return; }
      sfx(f === 'cursor' ? 'poof' : 'expand');
      morphing = { from: was / radius, t: 0, res };
    });

    // A hop: it goes out, mid() moves it, and it comes back there, so it never crosses the screen.
    const land = () => { if (!hop) return; const h = hop; hop = null; if (h.out) h.mid?.(); h.res(); };
    const blink = (mid) => new Promise((res) => {
      land();
      hop = { out: true, t: 0, mid, res };
      if (last.reduced || pres.state !== 'shown') land();
    });

    const appear = (variant, x = m.x, y = m.y) => {
      if (pres.state === 'shown' || pres.state === 'in') return false;
      const r = m.radius;
      Object.assign(m, { x: clamp(x, r, last.w - r), y: clamp(y, r, last.h - r), vx: 0, vy: 0, mode: 'rest', rest: 1.5, flung: false, dragging: false, stretch: 0 });
      m.tx = m.x; m.ty = m.y;
      Object.assign(pres, { state: last.reduced ? 'shown' : 'in', u: last.reduced ? 1 : 0, drop: variant === 'drop' });
      act = null;
      sfx(pres.drop ? 'drop' : 'materialize');
      return true;
    };
    const vanish = (instant = false) => {
      if (pres.state === 'hidden' || (!instant && pres.state === 'out')) return false;
      Object.assign(m, { mode: 'rest', vx: 0, vy: 0, dragging: false, flung: false });
      act = null;
      Object.assign(pres, { state: instant || last.reduced ? 'hidden' : 'out', u: 0 });
      if (!instant) sfx('dematerialize');
      return true;
    };
    const startAct = (name) => {
      if (!ACTS[name]) return;
      act = { state: ACTS[name], t: 0 };
      sq.kick(5);
      sfx(name);
    };

    // What the plugin (agent.js) works with.
    const kit = {
      m, face, sq, S: sfx, startAct, stopAct: () => { act = null; }, appear, vanish, blink, morph,
      get P() { return P; }, get R() { return radius; }, get tip() { return TIP; },
      get form() { return form; }, get userForm() { return userForm; },
      get presence() { return pres.state; }, get presU() { return pres.u; },
      // Nothing moving on the body itself: a still picture of it is all of it, so the voice helper can draw it.
      calmBody: () => pres.state === 'shown' && !hop && !act && !morphing && Math.abs(sq.x) < 0.04 && !m.dragging && !m.flung,
      // The body as drawn right now: PNG (base64) at the screen's scale, its size and where its centre is in it.
      sprite() {
        const r = pres.state === 'shown' ? self.prepare(last) : null;
        if (!r) return null;
        const dpr = last.dpr || 1, cv = document.createElement('canvas'), g = cv.getContext('2d');
        cv.width = Math.ceil((r.x1 - r.x0) * dpr); cv.height = Math.ceil((r.y1 - r.y0) * dpr);
        g.setTransform(dpr, 0, 0, dpr, -r.x0 * dpr, -r.y0 * dpr);
        self.draw(g, last);
        const png = cv.toDataURL('image/png').slice(22);
        return { open: png, shut: png, w: r.x1 - r.x0, h: r.y1 - r.y0, ax: m.x - r.x0, ay: m.y - r.y0 };
      },
    };
    const plug = R.agentPlugin?.(kit) ?? null;

    const state = () => (act ? act.state : pose?.mode ?? 'idle');
    const level = (st) => (st === 'talk' && R.voiceOut?.playing?.() ? R.voiceOut.level() : st === 'listen' ? pose?.heard ?? null : null);

    // The picture of the sphere. At rest it moves slowly, so half the frames are enough; standing still it is kept.
    const paintSphere = () => {
      const st = state(), theme = R.lightTheme ? 'light' : 'dark', still = R.sphere.reduced || last.reduced;
      const as = `${st}|${theme}|${form}|${radius}|${Object.values(R.sphere).join()}|${last.dpr}`;
      if (as === drawnAs && (still || since < (st === 'idle' ? 1 / 31 : 0))) return;
      const look = !still && Math.hypot(face.lookX, face.lookY) > 0.15 ? [face.lookX, face.lookY] : null;
      const size = radius * 2 < 38 ? radius / 0.43 : radius / 0.4;
      sphere.draw(Math.min(since, 0.1), { size, state: st, theme, opts: still ? { ...R.sphere, reduced: true } : R.sphere, level: level(st), look });
      canvas.cssSize = size; drawnAs = as; since = 0; tick++;
    };
    // The surface under it, with its hairline and shadow: drawn once per size and theme.
    const surface = () => {
      const dpr = last.dpr || 1, key = `${radius}|${R.lightTheme}|${dpr}`;
      if (disc?.key === key) return disc;
      const r = radius * SURFACE, half = r + SHADOW, cv = document.createElement('canvas'), g = cv.getContext('2d');
      cv.width = cv.height = Math.ceil(half * 2 * dpr);
      g.setTransform(dpr, 0, 0, dpr, half * dpr, half * dpr);
      const ring = (rad) => { g.beginPath(); g.arc(0, 0, rad, 0, R.TAU); };
      g.shadowColor = R.lightTheme ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.5)'; g.shadowBlur = 12 * dpr; g.shadowOffsetY = 4 * dpr;
      g.fillStyle = R.lightTheme ? '#FFFFFF' : '#0A0A0A'; ring(r); g.fill();
      g.shadowColor = 'transparent';
      g.strokeStyle = R.lightTheme ? 'rgba(0,0,0,.15)' : 'rgba(255,255,255,.17)'; g.lineWidth = 1; ring(r - 0.5); g.stroke();
      return (disc = { key, cv, half });
    };
    // Scale, opacity and lift of the whole body: coming, going, hopping or changing size.
    const view = () => {
      let s = 1, a = 1, dy = 0;
      if (pres.state === 'in') { const e = easeOut(pres.u); a = Math.min(1, pres.u * 2.5); if (pres.drop) dy = (e - 1) * (m.y + radius * 2); else s = 0.6 + 0.4 * e; }
      else if (pres.state === 'out') { const e = pres.u * pres.u; s = 1 - 0.35 * e; a = 1 - e; }
      if (hop) { const u = clamp(hop.t / BLINK, 0, 1), k = hop.out ? 1 - u : u; s *= 0.7 + 0.3 * k; a *= k; }
      if (morphing) s *= lerp(morphing.from, 1, easeOut(morphing.t / MORPH));
      return { s, a, dy };
    };

    const self = {
      mover: m, face, agent: plug?.api, appear, vanish, morph,
      get hidden() { return pres.state === 'hidden' || pres.state === 'out'; },
      // Fully gone (not even leaving): nothing of it is drawn.
      get gone() { return pres.state === 'hidden'; },
      get state() { return state(); },
      get form() { return form; },
      hit: (x, y) => !!plug?.hit?.(x, y),
      press: (x, y) => plug?.press?.(x, y),
      wheel: (dy) => plug?.wheel?.(dy),
      ghost: () => !!plug?.ghost?.(),
      // The owner's size. While a drawing holds it as its pen, it changes back to this one when it's let go.
      setForm(f) { userForm = FORMS.includes(f) ? f : 'default'; if (!plug?.ghost?.()) { settle(); swap(userForm); } },
      resize(e) { last = e; measure(); drawnAs = ''; },
      boop() { sq.kick(11); sfx('boop'); },
      grab() { sfx('grab'); },
      tap() { sfx('pip'); },
      bonk() { sq.kick(16); sfx('bonk'); },
      update(dt, e) {
        last = e; since += dt;
        if (pres.state === 'hidden') { land(); settle(); plug?.update?.(dt, e); return; }
        if (pres.state === 'shown') m.update(dt, e);
        else {
          // Popping up beside the cursor: it keeps moving with the cursor meanwhile.
          if (pres.state === 'in' && m.drive) m.drive(dt, e);
          pres.u = Math.min(1, pres.u + dt / (pres.state === 'out' ? OUT : pres.drop ? DROP : IN));
          if (pres.u >= 1) {
            pres.state = pres.state === 'in' ? 'shown' : 'hidden';
            if (pres.state === 'shown') { sq.kick(pres.drop ? 14 : 5); if (pres.drop) sfx('land'); }
          }
        }
        if (morphing && (morphing.t += dt) >= MORPH) settle();
        if (hop && (hop.t += dt) >= BLINK) { if (hop.out) { hop.mid?.(); hop.out = false; hop.t = 0; } else land(); }
        if (act && (act.t += dt) >= ACT_SECS) act = null;
        if (m.flung && !flung) sfx('whoosh');
        flung = m.flung;
        sq.update(dt);
        face.update(dt, e, m.x, m.y, m);
        pose = m.dragging || pres.state === 'out' ? null : plug?.pose?.(dt, e) ?? null;
        plug?.update?.(dt, e);
      },
      // Makes this frame's picture and returns the area it covers (CSS px) with a fingerprint of it, or null.
      prepare(e) {
        ready = false;
        // Drawn by the voice helper while it follows the cursor (m.native): nothing here until the page takes it back.
        if (pres.state === 'hidden' || m.native) return null;
        ready = true;
        paintSphere();
        const x = m.x + (pose?.ox ?? 0), y = m.y + (pose?.oy ?? 0), v = view();
        if (plug?.wide?.()) return { x0: 0, y0: 0, x1: e.w, y1: e.h, sig: NaN };
        const half = (radius * SURFACE + SHADOW) * Math.max(1, v.s) * 1.12;
        const box = [x - half, y + v.dy - half, x + half, y + v.dy + half];
        if (plug?.ghost?.()) { box[0] = Math.min(box[0], m.x - TIP[0] - 4); box[1] = Math.min(box[1], m.y - TIP[1] - 4); }
        const ext = plug?.extent?.();
        if (ext) { box[0] = Math.min(box[0], ext[0] - 20); box[1] = Math.min(box[1], ext[1] - 20); box[2] = Math.max(box[2], ext[2] + 20); box[3] = Math.max(box[3], ext[3] + 20); }
        const calm = !plug || plug.quiet?.();
        const sig = calm ? [tick, x.toFixed(1), y.toFixed(1), v.s.toFixed(3), v.a.toFixed(2), v.dy.toFixed(1), sq.x.toFixed(2), !!plug?.ghost?.()].join(' ') : NaN;
        return { x0: box[0], y0: box[1], x1: box[2], y1: box[3], sig };
      },
      draw(ctx, e) {
        if (!ready) this.prepare(e);
        // Reset even when there was nothing to show, or callers that only call draw() never paint again.
        const had = ready; ready = false;
        if (!had) return;
        const v = view(), d = surface(), w = canvas.cssSize, squash = clamp(sq.x * 0.05, -0.12, 0.12);
        ctx.save();
        ctx.globalAlpha = v.a;
        ctx.translate(m.x + (pose?.ox ?? 0), m.y + (pose?.oy ?? 0) + v.dy);
        ctx.scale(v.s * (1 + squash), v.s * (1 - squash));
        ctx.drawImage(d.cv, -d.half, -d.half, d.half * 2, d.half * 2);
        ctx.drawImage(canvas, -w / 2, -w / 2, w, w);
        ctx.restore();
        if (plug?.ghost?.()) {
          ctx.save();
          ctx.globalAlpha = v.a; ctx.translate(m.x - TIP[0], m.y - TIP[1]);
          ctx.fillStyle = S.ACCENTS[R.sphere.palette][R.lightTheme ? 'light' : 'dark'];
          ctx.strokeStyle = R.lightTheme ? '#FFFFFF' : '#0A0A0A'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round';
          ctx.fill(ARROW); ctx.stroke(ARROW);
          ctx.restore();
        }
        plug?.over?.(ctx, e);
      },
    };
    measure();
    return self;
  };

  R.register({ id: 'sidekick', label: 'Tandem', create });
})();
