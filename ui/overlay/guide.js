// Tandem Guide-Modus · Option C3 (Amber Spotlight + Docked Living Orb + openSkydive Top Glass Pill).
// Pure click-through visual guide: never clicks on its own, clears immediately on Esc Esc / Stop / window switch.
(() => {
  const R = window.Jarvis || (window.Jarvis = {});
  let root = null;
  let pillEl = null;
  let stepEl = null;
  let boxEl = null;
  let chipEl = null;
  let orbCanvas = null;
  let pillOrbCanvas = null;
  let rafId = null;
  let confirmTimer = null;
  let lastEscAt = 0;
  let active = false;

  const PTS = Array.from({ length: 96 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 96;
    const r = Math.sqrt(1 - y * y);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });

  function drawMiniOrb(cv, t, green) {
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, rad = w * 0.41;
    ctx.clearRect(0, 0, w, h);
    const rot = t * 0.9, cr = Math.cos(rot), sr = Math.sin(rot);
    for (const [x0, y0, z0] of PTS) {
      const x = x0 * cr - z0 * sr;
      const z = x0 * sr + z0 * cr;
      if (z < -0.25) continue;
      const wave = 0.5 + 0.5 * Math.sin(y0 * 4.1 - t * 3.0 + x0 * 2.0);
      const alpha = Math.max(0.16, ((z + 0.3) / 1.3) * (0.45 + 0.55 * wave));
      const size = (w / 48) * (0.95 + 0.85 * ((z + 1) / 2));
      ctx.fillStyle = green
        ? `rgba(16,185,129,${alpha.toFixed(2)})`
        : wave > 0.65
          ? `rgba(255,236,179,${alpha.toFixed(2)})`
          : `rgba(245,158,11,${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(cx + x * rad, cy + y0 * rad, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function ensureDom() {
    if (root) return;
    const style = document.createElement('style');
    style.id = 'tandem-guide-c3-style';
    style.textContent = `
      #tandem-guide-root{position:fixed;inset:0;pointer-events:none;z-index:2147483000;opacity:0;transition:opacity .2s ease;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter",sans-serif}
      #tandem-guide-root.on{opacity:1}
      #tandem-guide-pill{position:fixed;left:50%;top:18px;transform:translateX(-50%) translateY(-8px);display:inline-flex;align-items:center;gap:8px;max-width:min(540px,calc(100vw - 32px));padding:7px 12px 7px 9px;border-radius:999px;background:rgba(10,10,10,.9);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);box-shadow:0 0 0 1px rgba(255,255,255,.17),0 14px 36px rgba(0,0,0,.6);color:#EDEDED;font-size:12.5px;transition:transform .24s cubic-bezier(.22,1,.36,1)}
      #tandem-guide-root.on #tandem-guide-pill{transform:translateX(-50%) translateY(0)}
      #tandem-guide-pill .tg-stop{font-family:"Martian Mono",ui-monospace,monospace;font-size:10px;padding:2px 6px;border-radius:5px;background:rgba(255,255,255,.09);color:#A1A1A1;flex-shrink:0}
      #tandem-guide-box{position:fixed;border-radius:10px;box-shadow:0 0 0 1.5px rgba(245,158,11,.95),0 0 0 9999px rgba(0,0,0,.62),0 0 26px rgba(245,158,11,.36);transition:left .32s cubic-bezier(.22,1,.36,1),top .32s cubic-bezier(.22,1,.36,1),width .24s,height .24s,box-shadow .2s}
      #tandem-guide-root.confirm #tandem-guide-box{box-shadow:0 0 0 2px #10B981,0 0 0 9999px rgba(0,0,0,.44),0 0 30px rgba(16,185,129,.5)}
      #tandem-guide-orb{position:absolute;right:-34px;top:50%;transform:translateY(-50%);width:26px;height:26px;border-radius:50%;filter:drop-shadow(0 0 9px rgba(245,158,11,.75));transition:transform .24s cubic-bezier(.22,1,.36,1)}
      #tandem-guide-root.confirm #tandem-guide-orb{transform:translate(-14px,-50%) scale(.75);filter:drop-shadow(0 0 10px rgba(16,185,129,.8))}
      #tandem-guide-chip{position:absolute;left:50%;bottom:-31px;transform:translateX(-50%);display:inline-flex;align-items:center;gap:6px;background:rgba(10,10,10,.94);box-shadow:0 0 0 1px rgba(245,158,11,.45);color:#EDEDED;font-size:11px;font-weight:500;padding:4px 9px;border-radius:7px;white-space:nowrap}
      #tandem-guide-root.confirm #tandem-guide-chip{box-shadow:0 0 0 1px rgba(16,185,129,.6);color:#34D399}
      #tandem-guide-chip .tg-kbd{font-family:"Martian Mono",ui-monospace,monospace;font-size:9.5px;padding:1px 5px;border-radius:4px;background:#161616;color:#A1A1A1}
    `;
    document.head.appendChild(style);

    root = document.createElement('div');
    root.id = 'tandem-guide-root';
    root.setAttribute('aria-live', 'polite');

    pillEl = document.createElement('div');
    pillEl.id = 'tandem-guide-pill';
    pillOrbCanvas = document.createElement('canvas');
    pillOrbCanvas.width = 36;
    pillOrbCanvas.height = 36;
    pillOrbCanvas.style.cssText = 'width:18px;height:18px;border-radius:50%;flex-shrink:0';
    stepEl = document.createElement('span');
    stepEl.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    const stopTag = document.createElement('span');
    stopTag.className = 'tg-stop';
    stopTag.textContent = 'Esc Esc';
    pillEl.append(pillOrbCanvas, stepEl, stopTag);

    boxEl = document.createElement('div');
    boxEl.id = 'tandem-guide-box';
    orbCanvas = document.createElement('canvas');
    orbCanvas.id = 'tandem-guide-orb';
    orbCanvas.width = 52;
    orbCanvas.height = 52;
    chipEl = document.createElement('span');
    chipEl.id = 'tandem-guide-chip';
    boxEl.append(orbCanvas, chipEl);

    root.append(pillEl, boxEl);
    document.body.appendChild(root);

    // openSkydive-style Esc Esc instant stop
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !active) return;
      const now = Date.now();
      if (now - lastEscAt < 450) {
        clear();
        R.onGuideStop?.();
      }
      lastEscAt = now;
    }, true);
  }

  function startLoop() {
    if (rafId) return;
    const tick = (now) => {
      if (!active) { rafId = null; return; }
      const green = root?.classList.contains('confirm');
      const t = now * 0.001;
      drawMiniOrb(orbCanvas, t, green);
      drawMiniOrb(pillOrbCanvas, t, green);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function normalizeBounds(raw) {
    if (Array.isArray(raw) && raw.length >= 4) {
      return { x: Number(raw[0]) || 0, y: Number(raw[1]) || 0, w: Math.max(24, Number(raw[2]) || 80), h: Math.max(24, Number(raw[3]) || 32) };
    }
    if (raw && typeof raw === 'object') {
      return { x: Number(raw.x) || 0, y: Number(raw.y) || 0, w: Math.max(24, Number(raw.w ?? raw.width) || 80), h: Math.max(24, Number(raw.h ?? raw.height) || 32) };
    }
    return null;
  }

  function show(opts = {}) {
    ensureDom();
    if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
    const b = normalizeBounds(opts.bounds);
    const pad = 6;
    if (b) {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const left = Math.max(6, Math.min(vw - b.w - pad * 2 - 6, b.x - pad));
      const top = Math.max(54, Math.min(vh - b.h - pad * 2 - 38, b.y - pad));
      boxEl.style.display = 'block';
      boxEl.style.left = `${left}px`;
      boxEl.style.top = `${top}px`;
      boxEl.style.width = `${b.w + pad * 2}px`;
      boxEl.style.height = `${b.h + pad * 2}px`;
    } else {
      boxEl.style.display = 'none';
    }
    const label = opts.label ? `„${opts.label}“` : 'Ziel';
    stepEl.textContent = opts.step || `Tandem zeigt auf ${label} · kein Klick`;
    chipEl.innerHTML = opts.chip || `Klick darauf <span class="tg-kbd">⌘↵</span>`;
    root.classList.remove('confirm');
    root.classList.add('on');
    active = true;
    startLoop();
  }

  function confirm(opts = {}) {
    ensureDom();
    if (!active && opts.bounds) show(opts);
    const label = opts.label ? `„${opts.label}“` : 'Ziel';
    stepEl.textContent = opts.step || `${label} erneut geprüft → Klick ausgeführt`;
    chipEl.textContent = 'Ausgeführt ✓';
    root.classList.add('on', 'confirm');
    active = true;
    startLoop();
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => clear(), 1150);
  }

  function clear() {
    if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
    active = false;
    if (root) root.classList.remove('on', 'confirm');
  }

  R.guide = {
    show,
    confirm,
    clear,
    get active() { return active; },
  };
})();
