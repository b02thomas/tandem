// Tandem Cursor Companion (M43): moonlight sphere + pointer arrow + step pill + click ripple + approval/error card.
// Driven by both brain `screen.step` events and sidecar `kind:'hands'` events.
// Click-through everywhere except the interactive card buttons (exposed via Jarvis.companionHit / Jarvis.companionRects).
(() => {
  'use strict';
  const R = window.Jarvis || (window.Jarvis = {});
  const S = window.TandemSphere;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const ESC_WINDOW_MS = 600;
  const RIPPLE_SECS = 0.52;
  const LAND_SECS = 1.35;
  const REDUCED_LAND_SECS = 0.7;
  const HOLD_MS = 45_000; // between two steps of a turn; longer without a word means the turn got lost
  const ALONE_MS = 1500; // an app opened outside a turn (a background agent): shown briefly

  const ARROW_SVG = '<svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true"><path d="M3 2v15.2l4.1-3.8 2.7 6.2 2.8-1.2-2.7-6.1h5.6z" fill="var(--tc-orb)" stroke="var(--tc-surface)" stroke-width="1.6" stroke-linejoin="round"/></svg>';

  const STYLE = `
    #tandem-companion-root {
      --tc-sans: "Geist", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", sans-serif;
      --tc-mono: "Martian Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
      --tc-ease: cubic-bezier(.22,1,.36,1);
      --tc-surface: #0A0A0A; --tc-hover: #1A1A1A; --tc-text: #EDEDED; --tc-sub: #A1A1A1;
      --tc-line2: rgba(255,255,255,.17); --tc-cta-bg: #FFFFFF; --tc-cta-fg: #000000;
      --tc-lift: 0 10px 30px rgba(0,0,0,.5); --tc-orb: #F59E0B; --tc-green: #10B981; --tc-red: #EF4444;
      position: fixed; inset: 0; pointer-events: none; z-index: 2147483100;
      font: 400 13px/1.4 var(--tc-sans); color: var(--tc-text);
      -webkit-font-smoothing: antialiased; opacity: 0; transition: opacity .16s ease;
    }
    #tandem-companion-root[data-theme="light"] {
      --tc-surface: #FFFFFF; --tc-hover: #EDEDEE; --tc-text: #171717; --tc-sub: #5F5F66;
      --tc-line2: rgba(0,0,0,.15); --tc-cta-bg: #000000; --tc-cta-fg: #FFFFFF;
      --tc-lift: 0 8px 26px rgba(0,0,0,.16); --tc-orb: #D97706; --tc-green: #059669; --tc-red: #DC2626;
    }
    #tandem-companion-root.on { opacity: 1; }
    #tandem-companion-root.calm *, #tandem-companion-root.calm *::before { transition: none !important; }
    #tandem-companion-fx { position: fixed; inset: 0; pointer-events: none; }
    .tc-arrow {
      position: fixed; left: 0; top: 0; width: 20px; height: 22px; margin: -2px 0 0 -3px;
      transform-origin: 3px 2px; opacity: 0; pointer-events: none;
      transition: opacity .16s ease; will-change: transform;
    }
    .tc-arrow svg { display: block; filter: drop-shadow(0 2px 3px rgba(0,0,0,.3)); }
    .tc-co {
      position: fixed; left: 0; top: 0; width: 36px; height: 36px; border-radius: 18px;
      background: var(--tc-surface); color: var(--tc-text);
      box-shadow: 0 0 0 1px var(--tc-line2), var(--tc-lift);
      overflow: hidden; pointer-events: none; will-change: transform;
      transition: width .32s var(--tc-ease), height .32s var(--tc-ease), border-radius .32s var(--tc-ease);
    }
    .tc-co.card { border-radius: 16px; pointer-events: auto; }
    .tc-co canvas.tc-orb {
      position: absolute; left: 3px; top: 3px; width: 30px; height: 30px; pointer-events: none;
      transition: transform .32s var(--tc-ease);
    }
    .tc-co.card canvas.tc-orb { transform: translate(6px, 7px); }
    .tc-in {
      position: absolute; left: 0; top: 0; width: max-content; max-width: 340px; height: 36px;
      padding: 0 13px 0 40px; display: flex; align-items: center; gap: 8px;
      font-size: 12.5px; opacity: 0; transition: opacity .14s ease;
    }
    .tc-co.open .tc-in { opacity: 1; transition-delay: .08s; }
    .tc-co.card .tc-in { width: 262px; max-width: 262px; height: auto; display: block; padding: 12px 12px 12px 48px; }
    .tc-ti { font-weight: 500; line-height: 1.35; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 230px; }
    .tc-co.card .tc-ti { font-weight: 600; white-space: normal; max-width: none; font-size: 13px; }
    .tc-su { display: none; color: var(--tc-sub); font-size: 12px; line-height: 1.4; margin-top: 2px; }
    .tc-co.card .tc-su { display: block; }
    .tc-no { font: 500 9.5px var(--tc-mono); color: var(--tc-sub); flex-shrink: 0; }
    .tc-co.card .tc-no { display: none; }
    .tc-hint { font: 500 10px var(--tc-mono); color: var(--tc-orb); flex-shrink: 0; display: none; }
    .tc-hint.on { display: inline; }
    .tc-co.card .tc-hint { display: none !important; }
    .tc-ask { display: none; gap: 7px; margin: 11px 0 0 -36px; }
    #tandem-companion-root[data-s="ask"] .tc-ask.q,
    #tandem-companion-root[data-s="alert"] .tc-ask.a { display: flex; }
    .tc-btn {
      flex: 1; display: inline-flex; align-items: center; justify-content: center;
      min-height: 28px; padding: 0 10px; border: 0; border-radius: 7px;
      font: 500 12px/1 var(--tc-sans); white-space: nowrap; cursor: pointer;
      background: var(--tc-surface); color: var(--tc-text); box-shadow: 0 0 0 1px var(--tc-line2);
    }
    .tc-btn:hover { background: var(--tc-hover); }
    .tc-btn:active { transform: scale(.98); }
    .tc-btn.ok { background: var(--tc-cta-bg); color: var(--tc-cta-fg); box-shadow: none; font-weight: 600; }
    .tc-btn.ok:hover { opacity: .88; background: var(--tc-cta-bg); }
    .tc-pbar { display: none; height: 2px; border-radius: 1px; background: var(--tc-line2); overflow: hidden; margin: 11px 0 0 -36px; }
    .tc-co.card .tc-pbar { display: block; }
    #tandem-companion-root[data-s="alert"] .tc-pbar { display: none; }
    .tc-pbar i { display: block; height: 100%; background: var(--tc-orb); transform-origin: 0 0; }
  `;

  function stepText(action, label) {
    const act = String(action || '').toLowerCase();
    const clean = String(label || '').trim();
    if (act === 'click' || act === 'click_text' || act === 'double_click' || act === 'right_click' || act === 'click_at') {
      return clean ? `Klicke „${clean}“` : 'Klicke';
    }
    if (act === 'open') return clean ? `Öffne ${clean}` : 'Öffne die App';
    if (act === 'fill') return clean ? `Fülle „${clean}“ aus` : 'Fülle Feld aus';
    if (act === 'type') return 'Tippe Text';
    if (act === 'press' || act === 'key' || act === 'hotkey') return clean ? `Drücke ${clean}` : 'Drücke Taste';
    if (act === 'choose') return clean ? `Wähle „${clean}“` : 'Wähle Option';
    if (act === 'scroll') return 'Scrolle';
    if (act === 'drag') return 'Ziehe Element';
    if (act === 'wait') return 'Warte kurz';
    return clean || 'Arbeite am Bildschirm';
  }

  function askTitle(action, label) {
    const act = String(action || '').toLowerCase();
    const clean = String(label || '').trim();
    if (clean && (act === 'click' || act === 'click_text' || act === 'click_at' || !act)) return `Auf „${clean}“ klicken?`;
    if (clean) return `${clean} ausführen?`;
    return 'Diesen Schritt ausführen?';
  }

  function approveLabel(label) {
    const clean = String(label || '').trim();
    if (!clean || /send|absend|schick/i.test(clean)) return 'Senden';
    return 'Freigeben';
  }

  let root = null, fx = null, fxCtx = null, arrowEl = null, coEl = null, inEl = null;
  let tiEl = null, suEl = null, noEl = null, hintEl = null, okBtn = null, noBtn = null, fixBtn = null, closeBtn = null, barFill = null;
  let orb = null;
  let rafId = null, lastTs = 0;

  let active = false;
  let mode = 'idle'; // idle | step | ask | alert | land
  let runId = '';
  let cardId = null;
  let cardKind = 'brain'; // brain | sidecar
  let stepNo = null, stepTotal = null;
  let curAction = '', curLabel = '';
  let targetRect = null; // [x, y, w, h] in overlay coords
  let ptrPos = [0, 0];
  let ptrShown = false;
  let hitUntil = 0;
  let ripple = null; // { x, y, t, rgb }
  let springPos = null; // { p: [x, y], v: [0, 0] }
  let boxW = 36, boxH = 36;
  let landElapsed = 0;
  let landState = 'done'; // done | idle
  let lastEscAt = -Infinity;
  let hintTimer = null;
  let layoutKey = '';
  let heldAt = 0; // since when it waits for the next step of a turn that's still going (0: it isn't)
  let failed = false;

  let prefs = { theme: 'dark', opts: S ? S.options() : { style: 'mond', palette: 'amber', density: 1, tempo: 1, glow: 1, reduced: false } };

  const hooks = {
    onApprove: null,
    onCancel: null,
    onAbort: null,
    onOpenSettings: null,
    turnRunning: null, // () => is the turn these steps belong to still going?
    onHide: null, // ([x, y]) where the sphere was when it left
  };

  function currentTheme() {
    if (prefs.theme === 'light' || R.lightTheme || document.documentElement?.dataset?.theme === 'light') return 'light';
    return 'dark';
  }

  function currentOpts() {
    return R.sphere || prefs.opts || (S ? S.options() : { style: 'mond', palette: 'amber', density: 1, tempo: 1, glow: 1, reduced: false });
  }

  function isReduced() {
    return !!currentOpts().reduced;
  }

  function accentRgb(state) {
    if (state === 'alert') return '239,68,68';
    if (state === 'done') return '16,185,129';
    const pal = currentOpts().palette || 'amber';
    const th = currentTheme();
    const stops = S?.PALETTES?.[pal]?.[th] || S?.PALETTES?.amber?.dark;
    return stops ? stops[1].join(',') : '245,158,11';
  }

  function accentHex() {
    const pal = currentOpts().palette || 'amber';
    const th = currentTheme();
    return S?.ACCENTS?.[pal]?.[th] || (th === 'light' ? '#D97706' : '#F59E0B');
  }

  function syncTheme() {
    if (!root) return;
    const th = currentTheme();
    root.dataset.theme = th;
    root.style.setProperty('--tc-orb', accentHex());
    root.classList.toggle('calm', isReduced());
  }

  function homePos() {
    const w = window.innerWidth || 1280, h = window.innerHeight || 800;
    const safeB = R.safe?.bottom || 0;
    return [w / 2, h - safeB - 76];
  }

  function safeBounds() {
    const w = window.innerWidth || 1280, h = window.innerHeight || 800;
    const s = R.safe || {};
    return {
      l: (s.left || 0) + 12,
      t: (s.top || 0) + 12,
      r: w - (s.right || 0) - 12,
      b: h - (s.bottom || 0) - 12,
      w, h,
    };
  }

  function ensureDom() {
    if (root) return;
    const st = document.createElement('style');
    st.id = 'tandem-companion-style';
    st.textContent = STYLE;
    document.head.appendChild(st);

    root = document.createElement('div');
    root.id = 'tandem-companion-root';
    root.setAttribute('aria-live', 'polite');

    fx = document.createElement('canvas');
    fx.id = 'tandem-companion-fx';
    fxCtx = fx.getContext('2d');

    arrowEl = document.createElement('div');
    arrowEl.className = 'tc-arrow';
    arrowEl.innerHTML = ARROW_SVG;

    coEl = document.createElement('div');
    coEl.className = 'tc-co';

    const cv = document.createElement('canvas');
    cv.className = 'tc-orb';
    cv.setAttribute('aria-hidden', 'true');
    if (S?.Sphere) orb = new S.Sphere(cv);

    inEl = document.createElement('div');
    inEl.className = 'tc-in';

    tiEl = document.createElement('span');
    tiEl.className = 'tc-ti';
    suEl = document.createElement('span');
    suEl.className = 'tc-su';
    noEl = document.createElement('span');
    noEl.className = 'tc-no';
    hintEl = document.createElement('span');
    hintEl.className = 'tc-hint';
    hintEl.textContent = 'Noch einmal Esc zum Stoppen';

    const askQ = document.createElement('div');
    askQ.className = 'tc-ask q';
    noBtn = document.createElement('button');
    noBtn.type = 'button';
    noBtn.className = 'tc-btn no';
    noBtn.dataset.action = 'cancel';
    noBtn.textContent = 'Abbrechen';
    okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'tc-btn ok';
    okBtn.dataset.action = 'approve';
    okBtn.textContent = 'Senden';
    askQ.append(noBtn, okBtn);

    const askA = document.createElement('div');
    askA.className = 'tc-ask a';
    fixBtn = document.createElement('button');
    fixBtn.type = 'button';
    fixBtn.className = 'tc-btn ok fix';
    fixBtn.dataset.action = 'settings';
    fixBtn.textContent = 'Einstellungen öffnen';
    closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tc-btn close';
    closeBtn.dataset.action = 'close';
    closeBtn.textContent = 'OK';
    askA.append(fixBtn, closeBtn);

    const pbar = document.createElement('div');
    pbar.className = 'tc-pbar';
    barFill = document.createElement('i');
    pbar.appendChild(barFill);

    inEl.append(tiEl, suEl, noEl, hintEl, askQ, askA, pbar);
    coEl.append(cv, inEl);
    root.append(fx, arrowEl, coEl);
    document.body.appendChild(root);

    okBtn.addEventListener('click', (e) => { e.stopPropagation(); approve(); });
    noBtn.addEventListener('click', (e) => { e.stopPropagation(); cancel(); });
    fixBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hooks.onOpenSettings?.('Privacy_Accessibility');
      hide();
    });
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); hide(); });

    window.addEventListener('keydown', (e) => {
      if (!active) return;
      if (e.key === 'Escape') {
        if (onEsc()) e.preventDefault();
      } else if (e.key === 'Enter' && mode === 'ask' && !e.target?.closest?.('button')) {
        e.preventDefault();
        approve();
      }
    }, true);

    syncTheme();
    sizeFx();
    window.addEventListener('resize', sizeFx);
  }

  function sizeFx() {
    if (!fx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth || 1280, h = window.innerHeight || 800;
    fx.width = Math.round(w * dpr);
    fx.height = Math.round(h * dpr);
    fx.style.width = `${w}px`;
    fx.style.height = `${h}px`;
  }

  function clearHint() {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
    if (hintEl) hintEl.classList.remove('on');
    layoutKey = '';
  }

  function showHint() {
    ensureDom();
    if (hintTimer) clearTimeout(hintTimer);
    hintEl.classList.add('on');
    layoutKey = '';
    measureShell();
    hintTimer = setTimeout(() => {
      hintTimer = null;
      hintEl?.classList.remove('on');
      layoutKey = '';
      if (active) measureShell();
    }, 1200);
  }

  function toLocalBounds(raw) {
    if (!Array.isArray(raw) || raw.length < 4 || !raw.every(Number.isFinite)) return null;
    const o = R.origin || { x: 0, y: 0 };
    const x = raw[0] - o.x, y = raw[1] - o.y, w = Math.max(8, raw[2]), h = Math.max(8, raw[3]);
    const W = window.innerWidth || 1280, H = window.innerHeight || 800;
    const cx = x + w / 2, cy = y + h / 2;
    if (cx < -40 || cy < -40 || cx > W + 40 || cy > H + 40) return null;
    return [x, y, w, h];
  }

  function pointFor(rect) {
    if (!rect) return homePos();
    const S0 = safeBounds();
    return [clamp(rect[0] + rect[2] * 0.5, S0.l, S0.r), clamp(rect[1] + rect[3] * 0.5, S0.t, S0.b)];
  }

  function measureShell() {
    if (!coEl || !inEl) return;
    const isCard = mode === 'ask' || mode === 'alert';
    const isOpen = isCard || mode === 'step' || (mode === 'land' && !!tiEl.textContent);
    const key = `${mode}|${isCard}|${isOpen}|${tiEl.textContent}|${suEl.textContent}|${noEl.textContent}|${hintEl.classList.contains('on')}|${fixBtn.style.display}`;
    if (layoutKey === key) return;
    layoutKey = key;
    coEl.classList.toggle('card', isCard);
    coEl.classList.toggle('open', isOpen);
    boxW = isOpen ? Math.max(36, Math.ceil(inEl.offsetWidth)) : 36;
    boxH = isOpen ? Math.max(36, Math.ceil(inEl.offsetHeight)) : 36;
    coEl.style.width = `${boxW}px`;
    coEl.style.height = `${boxH}px`;
  }

  function targetShellPos() {
    const S0 = safeBounds();
    const [px, py] = ptrPos;
    let tx, ty;
    if (mode === 'ask' && targetRect) {
      tx = targetRect[0] + targetRect[2] - boxW;
      ty = targetRect[1] - 12 - boxH;
      if (ty < S0.t) ty = targetRect[1] + targetRect[3] + 12;
    } else if (mode === 'alert' && targetRect) {
      tx = targetRect[0] - 14;
      ty = targetRect[1] - 14 - boxH;
      if (ty < S0.t) ty = targetRect[1] + targetRect[3] + 14;
    } else if (mode === 'ask' || mode === 'alert') {
      const [hx, hy] = homePos();
      tx = hx - boxW / 2;
      ty = hy - boxH - 16;
    } else if (mode === 'land') {
      const [hx, hy] = homePos();
      tx = hx - boxW / 2;
      ty = hy - boxH / 2;
    } else {
      // Prototype offsets: beside & below target, flipped when near right or bottom edge.
      tx = px + 15;
      ty = py > S0.b - 68 ? py - 63 : py + 19;
      if (tx + boxW > S0.r) tx = px - boxW + 6;
      if (tx < S0.l) tx = S0.l;
    }
    return [clamp(tx, S0.l, Math.max(S0.l, S0.r - boxW)), clamp(ty, S0.t, Math.max(S0.t, S0.b - boxH))];
  }

  function stepSpring(to, dt, st, da) {
    if (!springPos) {
      const [hx, hy] = homePos();
      springPos = { p: isReduced() ? [...to] : [hx - 18, hy - 18], v: [0, 0] };
    }
    if (isReduced()) {
      springPos.p = [...to];
      springPos.v = [0, 0];
      return springPos.p;
    }
    for (let n = 0; n < 3; n++) {
      for (let i = 0; i < 2; i++) {
        springPos.v[i] += ((to[i] - springPos.p[i]) * st - springPos.v[i] * da) * (dt / 3);
        springPos.p[i] += springPos.v[i] * (dt / 3);
      }
    }
    return springPos.p;
  }

  function sphereState() {
    if (mode === 'ask') return 'ask';
    if (mode === 'alert') return 'alert';
    if (mode === 'land') return landState;
    return R.voiceOut?.playing?.() ? 'talk' : 'execute';
  }

  function setRootState(s) {
    if (root && root.dataset.s !== s) root.dataset.s = s;
  }

  function startLoop() {
    if (rafId) return;
    lastTs = performance.now();
    const tick = (now) => {
      if (!active) { rafId = null; return; }
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      render(dt, now);
      if (active) rafId = requestAnimationFrame(tick);
      else rafId = null;
    };
    rafId = requestAnimationFrame(tick);
  }

  function render(dt, now) {
    syncTheme();
    const st = sphereState();
    setRootState(st);
    measureShell();

    if (mode === 'step' && heldAt && now - heldAt > (hooks.turnRunning?.() ? HOLD_MS : ALONE_MS)) turnOver();
    if (mode === 'land') {
      landElapsed += dt;
      const limit = isReduced() ? REDUCED_LAND_SECS : LAND_SECS;
      if (landElapsed >= limit) {
        hide();
        return;
      }
    }

    const isCard = mode === 'ask' || mode === 'alert';
    const isLand = mode === 'land';
    const to = targetShellPos();
    const [x, y] = stepSpring(to, dt, isLand ? 420 : isCard ? 170 : 210, isLand ? 38 : isCard ? 24 : 25);
    coEl.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;

    const showArrow = ptrShown && (mode === 'step' || mode === 'ask');
    arrowEl.style.opacity = showArrow ? '1' : '0';
    if (showArrow) {
      const hitScale = now < hitUntil ? 0.8 : 1;
      arrowEl.style.transform = `translate(${ptrPos[0].toFixed(1)}px,${ptrPos[1].toFixed(1)}px) scale(${hitScale})`;
    }

    // Progress bar inside card (step progress)
    if (barFill) {
      const prog = stepNo && stepTotal ? clamp(stepNo / stepTotal, 0.08, 1) : 1;
      barFill.style.transform = `scaleX(${prog.toFixed(3)})`;
    }

    // Draw ripple on fx canvas
    if (fxCtx) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fxCtx.clearRect(0, 0, window.innerWidth || 1280, window.innerHeight || 800);
      if (ripple && !isReduced()) {
        ripple.t += dt;
        const ck = clamp(ripple.t / RIPPLE_SECS, 0, 1);
        if (ck >= 1) {
          ripple = null;
        } else {
          for (const d of [0, 0.24]) {
            const k = clamp((ck - d) / (1 - d), 0, 1);
            if (!k) continue;
            fxCtx.strokeStyle = `rgba(${ripple.rgb},${((1 - k) * (1 - k)).toFixed(2)})`;
            fxCtx.lineWidth = 2.2 * (1 - k) + 0.4;
            fxCtx.beginPath();
            fxCtx.arc(ripple.x, ripple.y, 4 + 25 * (1 - Math.pow(1 - k, 3)), 0, TAU);
            fxCtx.stroke();
          }
        }
      } else if (ripple && isReduced()) {
        ripple = null;
      }
    }

    // Draw Mondlicht sphere facing toward target
    if (orb) {
      let look = null;
      if (showArrow) {
        const dx = ptrPos[0] - (x + 18), dy = ptrPos[1] - (y + 18), len = Math.hypot(dx, dy);
        look = len > 14 ? [dx / len, dy / len] : [0.1, 0.1];
      }
      orb.draw(dt, { size: 30, state: st, theme: currentTheme(), opts: currentOpts(), look, level: st === 'talk' ? R.voiceOut.level() : null });
    }
  }

  function activate() {
    ensureDom();
    if (!active) {
      active = true;
      root.classList.add('on');
      R.guide?.clear?.();
      // The sphere that was listening goes to work: it leaves from where it stands, so there is only ever one.
      const body = R.tiles?.find((tile) => tile.creature?.agent)?.creature;
      if (body && !body.hidden) {
        const { x, y } = body.mover;
        springPos = { p: [x - 18, y - 18], v: [0, 0] };
        if (!ptrShown) ptrPos = [x - 33, y - 37];
      } else if (!ptrShown) ptrPos = homePos();
      body?.agent.hide({ instant: true });
    }
    startLoop();
  }

  function triggerRipple(state = 'execute') {
    if (!ptrShown || isReduced()) return;
    ripple = { x: ptrPos[0], y: ptrPos[1], t: 0, rgb: accentRgb(state) };
    hitUntil = performance.now() + 180;
  }

  function updateCounter() {
    if (!noEl) return;
    noEl.textContent = stepNo && stepTotal ? `${stepNo}/${stepTotal}` : '';
  }

  function beginReturn(text, state = 'done') {
    if (!active) return;
    clearHint();
    mode = 'land';
    landState = state;
    landElapsed = 0;
    cardId = null;
    ptrShown = false;
    tiEl.textContent = text;
    suEl.textContent = '';
    noEl.textContent = '';
    layoutKey = '';
    render(0, performance.now());
  }

  function hide() {
    clearHint();
    const left = active && springPos ? [springPos.p[0] + 18, springPos.p[1] + 18] : null;
    heldAt = 0;
    active = false;
    mode = 'idle';
    runId = '';
    cardId = null;
    stepNo = null;
    stepTotal = null;
    targetRect = null;
    ptrShown = false;
    ripple = null;
    springPos = null;
    layoutKey = '';
    lastEscAt = -Infinity;
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (root) {
      root.classList.remove('on');
      root.dataset.s = 'idle';
    }
    if (fxCtx) {
      fxCtx.setTransform(1, 0, 0, 1, 0, 0);
      fxCtx.clearRect(0, 0, fx.width, fx.height);
    }
    if (left) hooks.onHide?.(left);
  }

  function approve() {
    if (mode !== 'ask') return;
    const id = cardId;
    const kind = cardKind;
    cardId = null;
    mode = 'step';
    tiEl.textContent = stepText(curAction, curLabel);
    suEl.textContent = '';
    updateCounter();
    layoutKey = '';
    render(0, performance.now());
    hooks.onApprove?.(id, kind);
  }

  function cancel() {
    if (mode !== 'ask') return;
    const id = cardId;
    const kind = cardKind;
    hooks.onCancel?.(id, kind);
    beginReturn('Nicht gesendet.', 'idle');
  }

  function onEsc() {
    if (!active) return false;
    if (mode === 'ask') {
      cancel();
      return true;
    }
    if (mode === 'alert') {
      hide();
      return true;
    }
    if (mode === 'land') {
      hide();
      return true;
    }
    const now = performance.now();
    if (now - lastEscAt < ESC_WINDOW_MS) {
      lastEscAt = -Infinity;
      clearHint();
      hooks.onAbort?.();
      beginReturn('Gestoppt.', 'idle');
      return true;
    }
    lastEscAt = now;
    showHint();
    return true;
  }

  function onStep(ev) {
    if (!ev || typeof ev !== 'object') return;
    const phase = ev.phase;
    if (ev.runId) runId = String(ev.runId);
    if (Number.isFinite(ev.step)) stepNo = Number(ev.step);
    if (Number.isFinite(ev.total)) stepTotal = Number(ev.total);
    if (typeof ev.action === 'string') curAction = ev.action;
    if (typeof ev.label === 'string') curLabel = ev.label;

    const bounds = toLocalBounds(ev.bounds);
    if (bounds) {
      targetRect = bounds;
      ptrPos = pointFor(bounds);
      ptrShown = true;
    }

    if (phase === 'start' || phase === 'move') {
      activate();
      mode = 'step';
      cardId = null;
      tiEl.textContent = stepText(curAction, curLabel);
      suEl.textContent = '';
      updateCounter();
      layoutKey = '';
      render(0, performance.now());
    } else if (phase === 'done') {
      if (!active) activate();
      mode = 'step';
      tiEl.textContent = stepText(curAction, curLabel);
      updateCounter();
      triggerRipple('execute');
      layoutKey = '';
      render(0, performance.now());
    } else if (phase === 'ask') {
      activate();
      clearHint();
      mode = 'ask';
      cardId = ev.cardId || null;
      cardKind = 'brain';
      tiEl.textContent = askTitle(curAction, curLabel);
      suEl.textContent = 'Ich brauche kurz dein OK.';
      okBtn.textContent = approveLabel(curLabel);
      noEl.textContent = '';
      layoutKey = '';
      render(0, performance.now());
    } else if (phase === 'error') {
      activate();
      clearHint();
      mode = 'alert';
      cardId = null;
      ptrShown = false;
      const isAx = ev.error === 'accessibility';
      tiEl.textContent = isAx ? 'Mir fehlt eine Freigabe' : ev.error === 'changed' ? 'Fenster hat sich geändert' : 'Das hat nicht geklappt';
      suEl.textContent = isAx ? 'Tandem unter Bedienungshilfen einschalten.' : ev.error === 'changed' ? 'Der Knopf liegt woanders — nichts geklickt.' : 'Der Schritt konnte nicht ausgeführt werden.';
      fixBtn.style.display = isAx ? '' : 'none';
      closeBtn.textContent = isAx ? 'Später' : 'Schließen';
      noEl.textContent = '';
      layoutKey = '';
      render(0, performance.now());
    } else if (phase === 'abort') {
      if (active) beginReturn('Gestoppt.', 'idle');
    } else if (phase === 'end') {
      if (active) beginReturn('Fertig.', 'done');
    }
  }

  function onHands(m) {
    if (!m || typeof m !== 'object') return;
    if (m.on !== false) { heldAt = 0; failed = false; runId = ''; }
    if (m.open) {
      ptrShown = false;
      targetRect = null;
      activate();
      mode = 'step';
      cardId = null;
      curAction = 'open';
      curLabel = String(m.open);
      stepNo = stepTotal = null;
      tiEl.textContent = stepText(curAction, curLabel);
      suEl.textContent = '';
      updateCounter();
      layoutKey = '';
      heldAt = performance.now(); // opening has no end of its own: the turn's is
      render(0, performance.now());
    } else if (m.step) {
      const s = m.step;
      const bounds = toLocalBounds(s.bounds);
      if (!bounds) return;
      activate();
      mode = 'step';
      cardId = null;
      targetRect = bounds;
      ptrPos = pointFor(bounds);
      ptrShown = true;
      curAction = typeof s.action === 'string' ? s.action : 'click';
      curLabel = typeof s.label === 'string' ? s.label : '';
      stepNo = Number.isFinite(s.step) ? Number(s.step) : null;
      stepTotal = Number.isFinite(s.total) ? Number(s.total) : null;
      tiEl.textContent = stepText(curAction, curLabel);
      suEl.textContent = '';
      updateCounter();
      triggerRipple('execute');
      layoutKey = '';
      render(0, performance.now());
    } else if (m.borrow) {
      activate();
    } else if (m.on === true) {
      activate();
      mode = 'step';
      if (!tiEl.textContent) tiEl.textContent = 'Arbeite am Bildschirm';
      layoutKey = '';
      render(0, performance.now());
    } else if (m.on === false) {
      if (!active || mode !== 'step') return;
      if (hooks.turnRunning?.()) heldAt = performance.now();
      else beginReturn('Fertig.', 'done');
    }
  }

  /** The turn is over (its answer is there, or it failed): the steps it took are done. A brain run ends by itself (finishRun). */
  function turnOver() {
    if (!active || !heldAt || mode !== 'step') return;
    heldAt = 0;
    if (failed) hide(); else beginReturn('Fertig.', 'done');
  }

  /** The last thing it tried didn't work: the turn may still fix it, but it must not end on "Fertig." */
  function stepFailed() { if (active && mode === 'step') failed = true; }

  /** Makes room for a question beside the cursor. Its own card (a brain step waiting for a yes) stays. */
  function yieldTo() { if (active && (mode === 'step' || mode === 'land')) hide(); }

  function finishRun(ev) {
    if (!active || mode === 'ask' || mode === 'alert' || mode === 'land') return;
    if (runId && ev?.runId && ev.runId !== runId) return;
    beginReturn('Fertig.', 'done');
  }

  function cardRect() {
    if (!active || !coEl || (mode !== 'ask' && mode !== 'alert')) return null;
    const r = coEl.getBoundingClientRect();
    const w = Math.max(r.width, boxW);
    const h = Math.max(r.height, boxH);
    if (w <= 0 || h <= 0) return null;
    return [r.left, r.top, w, h];
  }

  R.companionHit = (x, y) => {
    const r = cardRect();
    if (!r) return false;
    return x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
  };

  R.companionRects = () => {
    const r = cardRect();
    return r ? [r] : [];
  };

  R.companion = {
    get active() { return active; },
    get mode() { return mode; },
    get cardId() { return cardId; },
    get hooks() { return hooks; },
    setPrefs(s) {
      if (!s || typeof s !== 'object') return;
      prefs = { theme: s.theme === 'light' ? 'light' : 'dark', opts: S ? S.options(s) : prefs.opts };
      syncTheme();
      if (active) render(0, performance.now());
    },
    onStep,
    onHands,
    finishRun,
    turnOver,
    stepFailed,
    yieldTo,
    onEsc,
    approve,
    cancel,
    hide,
  };
})();
