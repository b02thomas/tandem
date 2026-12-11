/* Motion layer: the variants chosen in design/jarvis-motion-gallery.html (export 2026-12-11), wired into the prototype.
   Numbers in the comments are the gallery card numbers. Everything collapses to instant state changes under
   prefers-reduced-motion. Logo: Companion. */
(() => {
'use strict';
const { $, ic, esc } = J;
const RM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const A = (el, kf, o) => (el && !RM() ? el.animate(kf, o) : null);
const OUT = 'cubic-bezier(.2,.8,.2,1)', SPRING = 'cubic-bezier(.34,1.3,.64,1)', IO = 'cubic-bezier(.65,0,.35,1)';
const later = (fn) => setTimeout(fn, 0);
const nowHM = () => new Date().toTimeString().slice(0, 5);
const drawChk = (s = 13, sw = 3) => `<svg class="ic dchk" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M20 6 9 17l-5-5"/></svg>`;

/* ---------- logo: Open Ring (thick ring open at the upper right, one dot waiting in the gap) ---------- */
const RING = 'M82.68 45.41A33 33 0 1 1 54.59 17.32', DOT = [73.33, 26.67];
J.logoSvg = (s, body = 'currentColor', dot = '#0070F3') => `<svg width="${s}" height="${s}" viewBox="0 0 100 100" aria-hidden="true"><path d="${RING}" fill="none" stroke="${body}" stroke-width="13" stroke-linecap="round"/><circle cx="${DOT[0]}" cy="${DOT[1]}" r="9" fill="${dot}"/></svg>`;
J.appIcon = (s) => `<svg width="${s}" height="${s}" viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="jvg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#18181B"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="100" height="100" rx="23" fill="url(#jvg)"/><rect x=".5" y=".5" width="99" height="99" rx="22.5" fill="none" stroke="#fff" stroke-opacity=".12"/><g transform="translate(14 14) scale(.72)"><path d="${RING}" fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round"/><circle cx="${DOT[0]}" cy="${DOT[1]}" r="9" fill="#0070F3"/></g></svg>`;
const brand = () => {
  const r = $('.rail-logo'); if (r && r.dataset.logo !== 'ring') { r.innerHTML = J.logoSvg(22); r.dataset.logo = 'ring'; }
  const t = $('.top-title'); if (t && !t.querySelector('svg')) t.insertAdjacentHTML('afterbegin', J.logoSvg(14));
};
(() => { const l = document.createElement('link'); l.rel = 'icon'; l.href = 'data:image/svg+xml,' + encodeURIComponent(J.appIcon(64).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')); document.head.append(l); })();

/* ---------- 29 B · the orb is the LED globe (golden-spiral points in LED cells, lit heart) in your orb colour ---------- */
const GLOBE_COL = { amber: ['150,90,20', '245,165,36', '255,200,90', '255,236,190'], blue: ['30,58,138', '59,130,246', '125,211,252', '224,242,254'], emerald: ['6,95,70', '16,185,129', '110,231,183', '209,250,229'], mono: ['63,63,70', '161,161,170', '228,228,231', '255,255,255'] };
const SPH = (() => { const n = 300, out = [], g = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), a = g * i; out.push([Math.cos(a) * r, y, Math.sin(a) * r]); } return out; })();
const cl = (v, a, b) => Math.max(a, Math.min(b, v));
J.globe = (cv, getMode, N = 30) => {
  const ctx = cv.getContext('2d'), grid = new Uint8Array(N * N); let spin = 0, t = 0, last = performance.now(), PAL = null, palK = '';
  const put = (x, y, l) => { const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= N || j >= N) return; const k = j * N + i; if (l > grid[k]) grid[k] = l; };
  const level = (m) => m === 'talk' ? cl(0.45 + 0.35 * Math.abs(Math.sin(t * 11.3)) * Math.abs(Math.sin(t * 2.9 + 1)) + 0.2 * Math.sin(t * 23), 0, 1) : m === 'listen' ? cl(0.35 + 0.3 * Math.abs(Math.sin(t * 4.1)), 0, 1) : m === 'think' ? 0.25 : 0.12 + 0.05 * Math.sin(t * 1.4);
  return function frame(now) {
    if (!cv.isConnected) return;
    const dt = RM() ? 0 : Math.min(.05, (now - last) / 1000); last = now; t += dt;
    const k = J.S.orbTheme in GLOBE_COL ? J.S.orbTheme : 'amber'; if (k !== palK) { palK = k; const c = GLOBE_COL[k].map((x) => x.split(',').map(Number)); PAL = [null, c[0], c[1], c[2], c[3]]; }
    const D = Math.min(2, devicePixelRatio || 1), px = Math.round(cv.clientWidth * D) || 64; if (cv.width !== px) { cv.width = cv.height = px; }
    const mode = getMode(), v = level(mode), cx = N / 2, cy = N / 2, rad = N * 0.36, L = 4; grid.fill(0);
    spin += (mode === 'think' ? 1.6 : 0.32) * dt;
    const cyw = Math.cos(spin), syw = Math.sin(spin), cp = Math.cos(-0.42), sp = Math.sin(-0.42), breath = 1 + 0.015 * Math.sin(t * 1.4), wavy = mode === 'talk' || mode === 'listen' ? v : 0.12;
    for (const p of SPH) {
      const band = Math.sin(p[1] * 7 - t * (mode === 'talk' ? 9 : 3)) * 0.5 + Math.sin(Math.atan2(p[2], p[0]) * 5 + t * 4) * 0.5, r = rad * breath * (1 + wavy * 0.16 * band);
      let X = p[0] * cyw + p[2] * syw, Z = -p[0] * syw + p[2] * cyw; const Y = p[1] * cp - Z * sp; Z = p[1] * sp + Z * cp;
      const x = cx + X * r, y = cy + Y * r;
      if (Z < -0.15) { put(x, y, 1); continue; }
      const lam = cl(-X * 0.45 - Y * 0.6 + Z * 0.66, 0, 1);
      put(x, y, cl(Math.round(1 + lam * 1.6 + Math.max(0, band) * wavy * 1.4 + (Z > 0.7 ? 0.4 : 0)), 1, L - 1));
    }
    const hr = Math.max(1, Math.round(rad * (0.17 + v * 0.07)));
    for (let y = -hr - 1; y <= hr + 1; y++) for (let x = -hr - 1; x <= hr + 1; x++) { const d = Math.hypot(x / (hr + 0.5), y / (hr + 0.5)); if (d > 1.35) continue; put(cx + x, cy + y, d < 0.55 ? L : d < 1 ? L - 1 : 2); }
    if (mode === 'think') for (let i = 0; i < 8; i++) { const a = t * 3.2 - i * 0.09; put(cx + Math.cos(a) * (rad + 1.5), cy + Math.sin(a) * (rad + 1.5) * 0.96, i < 3 ? L : i < 5 ? L - 1 : 2); }
    const C = px / N; ctx.clearRect(0, 0, px, px);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const l = grid[j * N + i]; if (!l) continue; const c = PAL[l]; ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fillRect(i * C + C * .1, j * C + C * .1, C * .8, C * .8); }
    requestAnimationFrame(frame);
  };
};
J.orbMode = () => (J.orb.listening ? 'listen' : J.typing ? 'think' : performance.now() < (J._speakUntil || 0) ? 'talk' : 'idle');
J.drawOrb = () => {
  const o = $('#orb'); o.classList.toggle('hidden', !J.S.orbShow && J.orb.mode === 'docked');
  if (o.querySelector('canvas.globe')) return;
  o.innerHTML = '<canvas class="globe" aria-hidden="true"></canvas>'; requestAnimationFrame(J.globe(o.firstChild, J.orbMode, 30));
};
J.drawOrb();

/* ---------- after-click hooks: handlers re-render synchronously, so a timeout(0) sees the final DOM ---------- */
const sameData = (el, ds) => Object.keys(ds).every((k) => el.dataset[k] === ds[k]);
const findLike = (act, ds) => [...document.querySelectorAll(`[data-act="${act}"]`)].find((e) => sameData(e, ds));
let lastClick = { rect: null, t: 0 };
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('button, [data-act], [data-go], [data-dlg]'); if (!el) return;
  lastClick = { rect: el.getBoundingClientRect(), t: performance.now() };
  // 01 · Press + halo on primary CTAs
  const cta = e.target.closest('.btn.p, .btn.a, .ac-cta, .hud button.p');
  if (cta && !RM()) { const h = document.createElement('i'); h.className = 'm-halo'; cta.append(h); setTimeout(() => h.remove(), 460); }
}, true);

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act, ds = { ...el.dataset };
  // 09 · Destructive confirm: click twice within 3 s instead of a dialog
  if (el.matches('.danger, .btn.danger') && !el.closest('#dlg')) {
    if (!el._armed) {
      e.preventDefault(); e.stopImmediatePropagation();
      el._armed = true; el._html = el.innerHTML; el.classList.add('m-armed'); let n = 3;
      const tick = () => { if (!el.isConnected || !el._armed) return; if (n === 0) { el._armed = false; el.innerHTML = el._html; el.classList.remove('m-armed'); A(el, [{ opacity: .4 }, { opacity: 1 }], { duration: 180 }); return; } el.innerHTML = `${ic('trash', 12)}Click again · ${n}`; n--; el._t = setTimeout(tick, 1000); };
      tick(); A(el, [{ transform: 'scale(.94)' }, { transform: 'scale(1)' }], { duration: 180, easing: SPRING });
      return;
    }
    clearTimeout(el._t); el._armed = false; J._skipConfirm = true; later(() => { J._skipConfirm = false; });
  }
  // 06 · Segmented control: remember where the pill was
  const segBtn = e.target.closest('.seg button');
  const segFrom = segBtn ? segBtn.parentElement.querySelector('button.on')?.getBoundingClientRect() : null;
  const segKey = segBtn ? (segBtn.dataset.act ? `[data-act="${segBtn.dataset.act}"]` : segBtn.parentElement.dataset.k ? `.seg[data-k="${segBtn.parentElement.dataset.k}"] button` : null) : null;
  const hadDrawer = !!$('.sdrawer'), drawerClone = hadDrawer ? $('.sdrawer').cloneNode(true) : null, drawerRect = hadDrawer ? $('.sdrawer').getBoundingClientRect() : null;
  later(() => {
    // 05 / 07 / 08 · just-toggled controls get one entrance beat
    const now = act ? findLike(act, ds) : null;
    if (now && now.matches('.tog, .chip, .chk')) { now.classList.remove('m-just'); void now.offsetWidth; now.classList.add('m-just'); setTimeout(() => now.classList.remove('m-just'), 700); }
    if (segKey && segFrom) segSlide(segKey, segFrom);
    // 17 · tree: guide line draws, then files slide in
    if (act === 'p-dir') { const d = document.querySelector(`.tn.dir[data-dir="${CSS.escape(ds.dir)}"]`), k = d?.nextElementSibling; if (k?.classList.contains('kids')) { A(k, [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], { duration: 200, easing: OUT }); [...k.children].forEach((c, i) => A(c, [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, delay: 60 + i * 35, easing: OUT, fill: 'backwards' })); } }
    // 19 · calendar side panel: push + dim
    const dr = $('.sdrawer');
    if (dr && !hadDrawer) drawerIn(dr);
    else if (!dr && hadDrawer && J.S.page === 'calendar') drawerOut(drawerClone, drawerRect);
  });
}, true);

function segSlide(key, from) {
  const btn = [...document.querySelectorAll(key)].find((b) => b.classList.contains('on') && b.closest('.seg')); if (!btn || RM()) return;
  const seg = btn.closest('.seg'), to = btn.getBoundingClientRect(), sr = seg.getBoundingClientRect();
  if (Math.abs(from.left - to.left) < 1) return;
  const pill = document.createElement('i'); pill.className = 'seg-ind'; seg.append(pill); seg.classList.add('seg-anim');
  const css = (r) => ({ transform: `translateX(${r.left - sr.left}px)`, width: r.width + 'px' });
  Object.assign(pill.style, { top: (to.top - sr.top) + 'px', height: to.height + 'px' });
  const a = pill.animate([css(from), css(to)], { duration: 220, easing: OUT, fill: 'forwards' });
  a.onfinish = () => { pill.remove(); seg.classList.remove('seg-anim'); };
}
function drawerIn(dr) {
  A(dr, [{ transform: 'translateX(105%)' }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.32,.72,0,1)' });
  document.querySelectorAll('.cal-h, .cal-b').forEach((p) => A(p, [{ opacity: 1 }, { opacity: .7 }], { duration: 360, easing: 'cubic-bezier(.32,.72,0,1)' }));
  [...dr.querySelectorAll('.sdb > *')].forEach((c, i) => A(c, [{ opacity: 0, transform: 'translateX(12px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: 120 + i * 40, easing: OUT, fill: 'backwards' }));
}
function drawerOut(clone, r) {
  if (!clone || RM()) return;
  Object.assign(clone.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: 40 });
  document.body.append(clone);
  clone.animate([{ transform: 'none' }, { transform: 'translateX(105%)' }], { duration: 260, easing: 'cubic-bezier(.32,.72,0,1)' }).onfinish = () => clone.remove();
  document.querySelectorAll('.cal-h, .cal-b').forEach((p) => A(p, [{ opacity: .7 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.32,.72,0,1)' }));
}

/* ---------- 09 · J.confirm is skipped after the second click ---------- */
const _confirm = J.confirm;
J.confirm = (o) => { if (J._skipConfirm) { J._skipConfirm = false; o.ok && o.ok(); return; } _confirm(o); };

/* ---------- 10 · Loading button: contracts to a circle, spinner, green check, back ---------- */
J.loadBtn = (el, done, label = 'Done') => {
  if (!el || el._loading) return done && done();
  if (RM()) return done && done();
  el._loading = true; const w = el.offsetWidth, h = el.offsetHeight, html = el.innerHTML;
  el.style.width = w + 'px'; el.classList.add('m-load'); el.innerHTML = '<span class="m-spin"></span>';
  el.animate([{ width: w + 'px' }, { width: h + 'px' }], { duration: 300, easing: OUT, fill: 'forwards' });
  setTimeout(() => {
    el.classList.add('m-ok'); el.innerHTML = drawChk(13, 3);
    el.querySelector('path').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, easing: 'ease-out', fill: 'both' });
    setTimeout(() => {
      el.innerHTML = `${ic('check', 12, 2.6)}${label}`; el.animate([{ width: h + 'px' }, { width: w + 'px' }], { duration: 300, easing: OUT, fill: 'forwards' });
      setTimeout(() => { el.classList.remove('m-load', 'm-ok'); el.innerHTML = html; el.style.width = ''; el.getAnimations().forEach((a) => a.cancel()); el._loading = false; done && done(); }, 900);
    }, 700);
  }, 900);
};
['auto-run', 'ws-sync'].forEach((k) => { const f = J.act[k]; if (!f) return; J.act[k] = (el) => { if (el && el.matches?.('.btn')) J.loadBtn(el, () => f(el), k === 'ws-sync' ? 'Synced' : 'Started'); else f(el); }; });

/* ---------- 11 · Dialog zooms out of the button that opened it, and back ---------- */
let dlgFrom = null;
const _dialog = J.dialog, _closeDlg = J.closeDlg;
J.dialog = (k, d) => {
  const wasOpen = $('#modal').classList.contains('open');
  _dialog(k, d);
  const dlg = $('#dlg'); dlgFrom = performance.now() - lastClick.t < 600 ? lastClick.rect : null;
  if (wasOpen || !dlgFrom || RM()) return;
  const r = dlg.getBoundingClientRect(), dx = dlgFrom.left + dlgFrom.width / 2 - (r.left + r.width / 2), dy = dlgFrom.top + dlgFrom.height / 2 - (r.top + r.height / 2);
  dlg.animate([{ transform: `translate(${dx}px,${dy}px) scale(.18)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.9,.25,1)' });
};
J.closeDlg = () => {
  const m = $('#modal'), dlg = $('#dlg');
  if (m.classList.contains('open') && !RM()) {
    const r = dlg.getBoundingClientRect(), ghost = m.cloneNode(true); ghost.removeAttribute('id'); ghost.querySelector('#dlg')?.removeAttribute('id'); ghost.style.pointerEvents = 'none'; ghost.style.animation = 'none'; document.body.append(ghost);
    const g = ghost.querySelector('.dlg'), to = dlgFrom && document.elementFromPoint(dlgFrom.left + 2, dlgFrom.top + 2) ? dlgFrom : null;
    const kf = to ? [{ transform: 'none', opacity: 1 }, { transform: `translate(${to.left + to.width / 2 - (r.left + r.width / 2)}px,${to.top + to.height / 2 - (r.top + r.height / 2)}px) scale(.18)`, opacity: 0 }] : [{ transform: 'none', opacity: 1 }, { transform: 'scale(.97)', opacity: 0 }];
    g.animate(kf, { duration: 180, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 190, fill: 'forwards' }).onfinish = () => ghost.remove();
  }
  _closeDlg();
};
J.act['dlg-x'] = J.closeDlg;

/* ---------- 12 · Popover: anchored scale + 18 ms item stagger, 100 ms fade out ---------- */
const _pop = J.pop, _popClose = J.popClose;
J.pop = (anchor, html, up = false) => {
  const p0 = $('#pop'); if (p0) { p0._closing?.cancel(); p0._closing = null; }
  _pop(anchor, html, up); const p = $('#pop'); if (!p || !p.classList.contains('open')) return;
  p.style.transformOrigin = up ? 'bottom left' : 'top left';
  A(p, [{ transform: 'scale(.95)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: OUT });
  [...p.querySelectorAll('.pi, .pop-l')].forEach((b, i) => A(b, [{ opacity: 0, transform: `translateY(${up ? 3 : -3}px)` }, { opacity: 1, transform: 'none' }], { duration: 160, delay: 30 + i * 18, easing: OUT, fill: 'backwards' }));
};
J.popClose = () => { const p = $('#pop'); if (!p || !p.classList.contains('open') || RM()) return _popClose(); const a = p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100 }); p._closing = a; a.onfinish = () => { if (p._closing === a) { p._closing = null; _popClose(); } }; };

/* ---------- 13 · Toasts: stacked deck, fan out on hover ---------- */
let fanned = false;
const stack = () => {
  const box = $('#toasts'), ts = [...box.children].filter((t) => !t.classList.contains('out')); if (!ts.length) { box.style.height = '0px'; return; }
  const h0 = ts[0].offsetHeight; let acc = 0;
  ts.forEach((t, i) => {
    const h = t.offsetHeight;
    const y = fanned ? acc : (i === 0 ? 0 : h0 - h + Math.min(i, 2) * 9);
    const s = fanned ? 1 : Math.max(.86, 1 - i * .05);
    t.style.transform = `translateY(${y}px) scale(${s})`; t.style.zIndex = String(50 - i); t.style.opacity = fanned || i < 3 ? (fanned ? 1 : String(1 - i * .18)) : '0'; t.style.pointerEvents = fanned || i === 0 ? 'auto' : 'none';
    acc += h + 8;
  });
  box.style.height = (fanned ? acc : h0 + Math.min(ts.length - 1, 2) * 9) + 'px';
};
new MutationObserver(() => requestAnimationFrame(stack)).observe($('#toasts'), { childList: true });
$('#toasts').addEventListener('mouseover', () => { if (!fanned) { fanned = true; stack(); } });
$('#toasts').addEventListener('mouseleave', () => { fanned = false; stack(); });

/* ---------- 14 · Bell: badge bump + one wiggle; panel rows stagger ---------- */
const _notify = J.notify;
J.notify = (n) => {
  _notify(n);
  const b = document.querySelector('[data-act="notif"]'); if (!b) return;
  const badge = b.querySelector('.badge, .nb, i, span'); if (badge) A(badge, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: .35 }, { transform: 'scale(.94)', offset: .7 }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
  const sv = b.querySelector('svg'); if (sv) { sv.style.transformOrigin = '50% 10%'; A(sv, [{ transform: 'rotate(0)' }, { transform: 'rotate(14deg)' }, { transform: 'rotate(-10deg)' }, { transform: 'rotate(6deg)' }, { transform: 'rotate(0)' }], { duration: 500, easing: 'ease-out' }); }
};
const _notif = J.act['notif'];
J.act['notif'] = (el) => { _notif(el); if ($('#npanel').classList.contains('open')) [...document.querySelectorAll('#npanel .nitem')].forEach((r, i) => A(r, [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 200, delay: i * 30, easing: OUT, fill: 'backwards' })); };

/* ---------- 18 · ⌘K: drop in, stagger, rows glide while filtering ---------- */
const _pal = J.act['palette'];
J.act['palette'] = (el) => {
  _pal(el); A($('#palette'), [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
  A($('.pal'), [{ transform: 'translateY(-8px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: OUT });
  [...document.querySelectorAll('#pal-l .po')].slice(0, 12).forEach((r, i) => A(r, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 40 + i * 20, fill: 'backwards' }));
};
const _palInp = J.inp['pal'];
J.inp['pal'] = (el) => {
  const before = new Map([...document.querySelectorAll('#pal-l .po')].map((r) => [r.textContent, r.getBoundingClientRect().top]));
  _palInp(el);
  document.querySelectorAll('#pal-l .po').forEach((r) => { const t0 = before.get(r.textContent), t1 = r.getBoundingClientRect().top; if (t0 == null) A(r, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 }); else if (Math.abs(t0 - t1) > 1) A(r, [{ transform: `translateY(${t0 - t1}px)` }, { transform: 'none' }], { duration: 180, easing: OUT }); });
};

/* ---------- 20 · Page transition: header first, then each card 40 ms later ---------- */
const _rs = J.renderStage;
J.renderStage = (keep, anim) => {
  _rs(keep, anim);
  const st = $('#stage');
  if (anim && !RM()) {
    A($('#page-h'), [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT });
    const items = [...st.querySelectorAll('.card, .kpi, .appc, .sugg, .acard, .bubs, .th, .lane, .tbl, .cal-h, .msg')].filter((e, i, arr) => !arr.some((p) => p !== e && p.contains(e))).slice(0, 14);
    items.forEach((e, i) => A(e, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 40 + i * 40, easing: OUT, fill: 'backwards' }));
  }
  if (J.S.page === 'chat') chatAfter(anim);
  if (J.S.page === 'projects') focusDim();
  if (J.S.page === 'automations') suggShimmer();
  if (J.S.page === 'ready') { typeUpdate(); snzPill(); }
};

/* ---------- Chat: 21 rise, 22 thinking shimmer, 23 word fade-in, 24 steps timeline → summary, 26 handoff ---------- */
const openSteps = new Set(), seenCards = new Set(), lanePct = {}, laneStat = {};
const STEPS = { coach: ['Reading Calendar · Sat free 07:00–12:00', 'Checking Health · HRV 62, slept 7 h 20', 'Looking at your last long runs', 'Drafting the plan · 16 km Zone 2'], verein: ['Searching Verein/_context', 'Reading satzung.md', 'Drafting the answer'], _: ['Reading scoped folders', 'Working on it', 'Writing the result'] };
function foldSteps(box, key, play) {
  const steps = [...box.querySelectorAll('.step')].map((s) => s.textContent); if (!steps.length) return;
  const sum = () => { box.className = 'steps m-steps'; box.innerHTML = `<button class="step m-sum" data-k="${key}">${ic('check', 11, 2.4)}${steps.length} step${steps.length > 1 ? 's' : ''}${ic('chevd', 11)}</button>${openSteps.has(key) ? `<div class="m-tl">${steps.map((s) => `<span>${esc(s)}</span>`).join('')}</div>` : ''}`; box.querySelector('.m-sum').onclick = () => { openSteps.has(key) ? openSteps.delete(key) : openSteps.add(key); sum(); }; };
  if (!play || RM()) return sum();
  box.className = 'steps m-steps'; box.innerHTML = '<div class="m-tl live"></div>'; const tl = box.firstChild;
  steps.forEach((s, i) => setTimeout(() => { if (!box.isConnected) return; tl.insertAdjacentHTML('beforeend', `<span>${esc(s)}</span>`); A(tl.lastChild, [{ opacity: 0, transform: 'translateX(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT }); }, i * 220));
  setTimeout(() => { if (!box.isConnected) return; const h = box.offsetHeight; sum(); A(box, [{ height: h + 'px', opacity: .7 }, { height: box.offsetHeight + 'px', opacity: 1 }], { duration: 260, easing: OUT }); }, steps.length * 220 + 700);
}
function streamWords(el) {
  if (RM()) return 0; let i = 0;
  const walk = (node) => { [...node.childNodes].forEach((c) => { if (c.nodeType === 3) { const frag = document.createDocumentFragment(); c.textContent.split(/(\s+)/).forEach((w) => { if (!w) return; if (/^\s+$/.test(w)) { frag.append(w); return; } const s = document.createElement('span'); s.className = 'm-w'; s.style.animationDelay = (i++ * 45) + 'ms'; s.textContent = w; frag.append(s); }); c.replaceWith(frag); } else if (c.nodeType === 1) { c.classList.add('m-w'); c.style.animationDelay = (i++ * 45) + 'ms'; } }); };
  walk(el); return i * 45 + 180;
}
const seen = {};   // agent -> { n, at: [first-seen time per message] }
function chatAfter(anim) {
  const msgs = [...document.querySelectorAll('#msgs > .msg')].filter((m) => !m.querySelector('.think')), t = performance.now();
  const S = seen[J.S.agent] || (seen[J.S.agent] = { n: anim ? msgs.length : msgs.length, at: [] });
  if (!seen[J.S.agent].init) { S.init = true; S.n = msgs.length; }
  for (let i = S.n; i < msgs.length; i++) S.at[i] = t; S.n = Math.max(S.n, msgs.length);
  msgs.forEach((m, idx) => {
    const key = J.S.agent + ':' + idx, isNew = S.at[idx] != null && t - S.at[idx] < 300;
    if (isNew) A(m, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT });
    let wait = 0; if (isNew && !m.classList.contains('me')) { wait = streamWords(m.querySelector('.m-text')); J._speakUntil = performance.now() + Math.max(900, wait); }
    const st = m.querySelector('.steps'); if (st) { if (isNew && wait) { st.style.visibility = 'hidden'; setTimeout(() => { st.style.visibility = ''; foldSteps(st, key, true); }, wait); } else foldSteps(st, key, isNew); }
    const card = m.querySelector('.subcard'); if (card) laneCard(card, m, key, isNew);
  });
  const box = $('#msgs'); if (box && msgs.some((m, i) => S.at[i] != null && t - S.at[i] < 300)) box.scrollTop = box.scrollHeight; else if (box && box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight;
}
function laneCard(card, msg, key, isNew) {
  const th = J.threads[J.S.agent] || [], data = th.filter((x) => !x.day)[[...document.querySelectorAll('#msgs > .msg')].indexOf(msg)]?.card;
  const lane = data && J.lanes.find((l) => l.id === data.lane); if (!lane) return;
  const bar = card.querySelector('.bar i'), pill = card.querySelector('.pill'), list = STEPS[data.agent] || STEPS._;
  // smooth bar: animate from the last width we showed
  const p0 = lanePct[lane.id] ?? (isNew ? 0 : lane.pct); if (bar && p0 !== lane.pct) A(bar, [{ width: p0 + '%' }, { width: lane.pct + '%' }], { duration: 850, easing: 'ease-out' }); lanePct[lane.id] = lane.pct;
  // step line under the bar + percentage that matches the bar
  const foot = card.querySelector('.row.tiny'); const pc = document.createElement('span'); pc.className = 'mono m-pc'; pc.textContent = lane.status === 'done' ? '' : Math.round(lane.pct) + '%'; foot?.querySelector('.sp')?.after(pc);
  const ln = document.createElement('div'); ln.className = 'hsteps';
  if (lane.status === 'done') ln.innerHTML = `<span class="hs-ln">${ic('check', 11, 2.6)}<b>${list.length} steps</b><span class="muted">${esc(list.map((s) => s.split(' · ')[0].split(' ')[0]).join(', '))}</span></span>`;
  else { const i = Math.min(list.length - 1, Math.floor(lane.pct / (100 / list.length))); const [a, b] = list[i].split(' · '); ln.innerHTML = `<span class="hs-ln"><span class="hdot"></span><b>${esc(a)}</b>${b ? `<span class="muted">${esc(b)}</span>` : ''}</span>`; if (laneStat[lane.id + 's'] !== i) { A(ln.firstChild, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: OUT }); laneStat[lane.id + 's'] = i; } }
  card.querySelector('.bar')?.after(ln);
  if (lane.status === 'running') card.querySelector('.bar')?.classList.add('working');
  if (laneStat[lane.id] === 'running' && lane.status === 'done' && pill) { pill.innerHTML = `${ic('check', 10, 3)}Done`; A(pill, [{ transform: 'scale(1.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.3,1.5,.5,1)' }); }
  laneStat[lane.id] = lane.status;
  if (isNew && !seenCards.has(lane.id)) { seenCards.add(lane.id); beam(msg.querySelector('.m-av .av, .m-av > *'), card.querySelector('.av, .avatar, .row > *:first-child'), card); }
}
function beam(fromEl, toEl, card) {
  if (!fromEl || !toEl || RM()) return;
  card.classList.add('m-handing'); A(card, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: OUT });
  setTimeout(() => {
    if (!card.isConnected) return; const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2, bx = b.left + b.width / 2, by = b.top + b.height / 2, d = `M${ax} ${ay} C${ax + 230} ${ay - 26} ${bx + 150} ${by - 80} ${bx} ${by}`;
    const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('class', 'm-beam');
    sv.innerHTML = `<defs><filter id="mbg" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs><path class="bp" d="${d}" pathLength="1"/><path class="bt" d="${d}" pathLength="1"/><circle class="bh" r="7" filter="url(#mbg)"/><circle class="bc" r="2.6"/>`;
    document.body.append(sv); const path = sv.querySelector('.bp'), trail = sv.querySelector('.bt'), halo = sv.querySelector('.bh'), core = sv.querySelector('.bc'), L = path.getTotalLength();
    path.animate([{ strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: .5, offset: .6 }, { strokeDashoffset: 0, opacity: 0 }], { duration: 1300, easing: 'ease-out', fill: 'forwards' });
    const t0 = performance.now(); const step = (t) => { const k = Math.min(1, (t - t0) / 1000), e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2, p = path.getPointAtLength(e * L); [halo, core].forEach((c) => { c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); }); const tail = Math.max(0, e - .22); trail.style.strokeDasharray = `${e - tail} 1`; trail.style.strokeDashoffset = String(-tail); trail.style.opacity = String(1 - Math.max(0, (k - .85) / .15)); if (k < 1) requestAnimationFrame(step); else { [halo, core].forEach((c) => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' })); const live = document.querySelector('.subcard.m-handing .av') || toEl; live.animate([{ boxShadow: '0 0 0 0 rgba(16,185,129,.9)' }, { boxShadow: '0 0 0 12px rgba(16,185,129,0)' }], { duration: 700, easing: 'ease-out' }); document.querySelectorAll('.subcard.m-handing').forEach((c) => c.classList.remove('m-handing')); setTimeout(() => sv.remove(), 400); } };
    requestAnimationFrame(step);
  }, 260);
}

/* ---------- 31 · Last change: other lines dim, the changed line lifts, then the page relaxes ---------- */
let lastHl = '';
function focusDim() {
  const hl = document.querySelector('.blk.hl'); if (!hl) { lastHl = ''; return; }
  const key = hl.textContent.slice(0, 60); if (key === lastHl) return; lastHl = key;
  const doc = hl.parentElement; if (RM()) return;
  doc.classList.add('m-focus'); setTimeout(() => doc.classList.remove('m-focus'), 1800);
}

/* ---------- 36 · Automation suggestion: one light sweep; Accept shrinks into the list's first row ---------- */
let swept = false;
function suggShimmer() { if (swept) return; const s = document.querySelectorAll('.sugg'); if (!s.length) return; swept = true; s.forEach((c, i) => { const sh = document.createElement('i'); sh.className = 'm-sweep'; sh.style.animationDelay = (250 + i * 120) + 'ms'; c.append(sh); setTimeout(() => sh.remove(), 1600); }); }
const _sugg = J.act['sugg-ok'];
J.act['sugg-ok'] = (el) => {
  const card = el.closest('.sugg'), row = document.querySelector('.tbl tr:nth-child(2), .auto-row, .arow');
  if (!card || !row || RM()) return _sugg(el);
  const a = card.getBoundingClientRect(), b = row.getBoundingClientRect();
  card.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${Math.min(1, b.width / a.width)},${(b.height / a.height).toFixed(3)})`, opacity: .2 }], { duration: 320, easing: OUT, fill: 'forwards' });
  setTimeout(() => { _sugg({ ...el, closest: () => null, dataset: el.dataset }); }, 0);
};

/* ---------- 03 · Approve & Send (Inbox): the draft collapses into one "Sent" line ---------- */
J.act['ib-send'] = (el) => {
  const t = J.inbox.threads.find((x) => x.id === el.dataset.t), card = $('#draft');
  const commit = () => { t.sent = nowHM(); if (t.edit && t.edit !== t.draft) t.styleNote = t.edit.length < t.draft.length ? 'You prefer shorter replies here' : 'You add more detail for this sender'; J.refresh(); J.toast({ kind: 'ok', title: 'Sent', body: `Reply to ${t.from} sent via ${J.APPS[t.src].name}.` }); if (t.styleNote) setTimeout(() => J.toast({ kind: 'suggestion', title: 'Style note saved', body: t.styleNote + '. Used in future drafts.' }), 700); };
  if (!card || RM()) return commit();
  const h0 = card.offsetHeight; card.classList.add('m-sentline'); card.innerHTML = `<div class="m-sl">${drawChk(14, 3)}<b>Sent ${nowHM()}</b><span class="muted">· Reply to ${esc(t.from)} · ${J.APPS[t.src].name}</span></div>`;
  card.animate([{ height: h0 + 'px' }, { height: '46px' }], { duration: 520, easing: OUT, fill: 'forwards' });
  card.querySelector('path').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, delay: 200, easing: 'ease-out', fill: 'both' });
  setTimeout(commit, 900);
};

/* ---------- 04 · Approve & File: row compresses into a chip, slides into the folder, folder nods ---------- */
J.fly = (fromEl, toSel, label) => {
  const to = typeof toSel === 'string' ? $(toSel) : toSel; if (!fromEl || !to) return;
  const row = fromEl.closest('tr, .th, .card') || fromEl, a = row.getBoundingClientRect(), b = to.getBoundingClientRect();
  if (RM()) return;
  const g = document.createElement('div'); g.className = 'flyer m-chip'; g.innerHTML = `${ic('doc', 12)}${esc(label)}`; document.body.append(g);
  Object.assign(g.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', transition: 'none' });
  const gw = Math.min(260, label.length * 6.6 + 40);
  g.animate([{ width: a.width + 'px', height: a.height + 'px', borderRadius: '8px', opacity: .9, transform: 'none' }, { width: gw + 'px', height: '28px', borderRadius: '14px', opacity: 1, transform: `translate(${(a.width - gw) / 2}px,${a.height / 2 - 14}px)`, offset: .35 }, { width: gw + 'px', height: '28px', borderRadius: '14px', opacity: .2, transform: `translate(${b.left + 12 - a.left}px,${b.top + b.height / 2 - 14 - a.top}px) scale(.5)` }], { duration: 820, easing: IO, fill: 'forwards' });
  setTimeout(() => { g.remove(); const ic2 = to.querySelector('svg') || to; ic2.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-12deg) scale(1.15)' }, { transform: 'rotate(6deg)' }, { transform: 'none' }], { duration: 360, easing: 'ease-out' }); to.classList.add('ping'); setTimeout(() => to.classList.remove('ping'), 700); }, 800);
};

/* ---------- 28 · Voice: oscilloscope line + words appear while you speak ---------- */
J.orbSpring = true;
const O = J.orb, SAMPLES = { calendar: 'verschieb die Vorstandssitzung um 30 Minuten', fitness: 'log 5 km run in 27 minutes', inbox: 'fasse die ungelesenen Mails zusammen', chat: '@Fitness Coach plan my long run on Saturday', ready: 'mach die Antwort kürzer' };
const wave = $('#ask .wave'); wave.innerHTML = '<svg width="110" height="26" viewBox="0 0 110 26" aria-hidden="true"><path class="w1"/><path class="w2"/><path class="w3"/></svg>';
let vTok = 0;
const stopVoice = () => { vTok++; O.listening = false; $('#orb').classList.remove('listening'); $('#ask').classList.remove('listening'); $('#ask').style.boxShadow = ''; };
const startVoice = () => {
  const tok = ++vTok, inp = $('#ask-in'), text = SAMPLES[J.S.page] || 'was steht heute noch an?', words = text.split(' ');
  O.listening = true; $('#orb').classList.add('listening'); $('#ask').classList.add('listening'); inp.value = ''; inp.placeholder = 'Listening… (Gemini Live, barge-in on)';
  const ps = [...wave.querySelectorAll('path')], t0 = performance.now(); let lv = 0;
  const amp = (s) => (s < words.length * .3 + .2 ? Math.min(1, s * 2) : 0) * (.35 + .3 * Math.abs(Math.sin(s * 5.3)) + .25 * Math.abs(Math.sin(s * 11.7 + 1)) + .1 * Math.random());
  const frame = (t) => { if (tok !== vTok) return; const s = (t - t0) / 1000; lv += (amp(s) - lv) * .2; ps.forEach((p, k) => { let d = ''; for (let i = 0; i <= 55; i++) { const env = Math.sin(Math.PI * i / 55), Y = 13 + Math.sin(i * (.35 + k * .12) + t / (160 - k * 30)) * env * lv * (10 - k * 2.5); d += (i ? 'L' : 'M') + i * 2 + ' ' + (RM() ? 13 : Y).toFixed(1); } p.setAttribute('d', d); }); $('#ask').style.boxShadow = `0 0 0 1.5px var(--accent), 0 0 ${(14 + lv * 30).toFixed(0)}px rgba(0,112,243,${(.15 + lv * .25).toFixed(2)})`; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  words.forEach((w, i) => setTimeout(() => { if (tok !== vTok) return; inp.value += (i ? ' ' : '') + w; if (i === words.length - 1) setTimeout(() => { if (tok === vTok) { stopVoice(); inp.focus(); } }, 450); }, 300 + i * 260));
};

/* ---------- 38–41 · Orb: spring follow + trail, window grows from the orb, double ripple, HUD unrolls ---------- */
const _orb = J.act['orb'];
J.act['orb'] = (el) => {
  if (O.mode === 'docked') return O.listening ? stopVoice() : startVoice();
  _orb(el);
  const h = $('#hud'); if (O.hud && !RM()) { h.animate([{ clipPath: 'inset(0 100% 0 0 round 14px)', opacity: .6 }, { clipPath: 'inset(0 0% 0 0 round 14px)', opacity: 1 }], { duration: 240, easing: OUT }); [...h.children].forEach((b, i) => b.animate([{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, delay: 60 + i * 30, easing: OUT, fill: 'backwards' })); }
};
J.orbPulse = () => {
  const o = $('#orb'); if (!o || RM()) return;
  [0, 180].forEach((d) => { const r = document.createElement('i'); r.className = 'm-ring'; o.append(r); r.animate([{ transform: 'scale(1)', opacity: .8 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: 900, delay: d, easing: OUT, fill: 'both' }).onfinish = () => r.remove(); });
  o.querySelector('svg')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
};
const _open = J.act['open-win'];
J.act['open-win'] = (el) => {
  const w = $('#win'), ox = O.x, oy = O.y;
  if (RM()) return _open(el);
  w.style.transition = 'none'; _open(el); void w.offsetWidth;
  w.animate([{ transformOrigin: `${ox}px ${oy}px`, transform: 'scale(.06)', opacity: .2, borderRadius: '40px', filter: 'blur(2px)' }, { transformOrigin: `${ox}px ${oy}px`, transform: 'none', opacity: 1, borderRadius: '0px', filter: 'none' }], { duration: 460, easing: OUT });
  setTimeout(() => { w.style.transition = ''; }, 480);
};
// spring follow with a three-dot comet trail while the window is closed (k=170, c=18)
const trail = [0, 1, 2].map((i) => { const d = document.createElement('i'); d.className = 'm-trail'; d.style.opacity = String(.32 - i * .09); d.style.width = d.style.height = (9 - i * 2) + 'px'; document.body.append(d); return d; });
const hist = []; let vx = 0, vy = 0, sx = O.x, sy = O.y, last = performance.now();
(function follow(t) {
  const dt = Math.min(.033, (t - last) / 1000); last = t;
  const free = O.mode === 'free' && !O.hud && J.S.orbFollow;
  if (free && !RM()) {
    const tx = O.mx + 38, ty = O.my + 38; vx += ((tx - sx) * 170 - vx * 18) * dt; vy += ((ty - sy) * 170 - vy * 18) * dt; sx += vx * dt; sy += vy * dt;
    O.x = sx; O.y = sy; hist.unshift([sx, sy]); hist.length = Math.min(hist.length, 18);
    trail.forEach((d, i) => { const p = hist[(i + 1) * 5]; if (!p) return; d.style.display = 'block'; d.style.transform = `translate(${p[0] - 4}px,${p[1] - 4}px)`; });
  } else { sx = O.x; sy = O.y; vx = vy = 0; hist.length = 0; trail.forEach((d) => { d.style.display = 'none'; }); }
  requestAnimationFrame(follow);
})(performance.now());


/* ---------- Action cards: 42 B into the app bubble · 43 B swipe/drag · 44 B type in place · 45 C into the clock ---------- */
let undoFrom = null;
J.acLeave = (el, dir, c) => {
  if (RM()) return 0;
  const a = el.getBoundingClientRect(), mid = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  if (dir === 'out-up') {
    const bi = document.querySelector(`.bub[data-v="${c.src}"] .bub-i`) || document.querySelector('.bub .bub-i'); if (!bi) return 0;
    const b = bi.getBoundingClientRect(), [ax, ay] = mid(a), [bx, by] = mid(b), dx = bx - ax, dy = by - ay;
    el.style.transition = 'none';
    el.animate([{ transform: 'none', opacity: 1, borderRadius: '14px' }, { transform: `translate(${dx * .3}px,${dy * .5 - 60}px) scale(.42)`, opacity: .95, borderRadius: '40px', offset: .45 }, { transform: `translate(${dx}px,${dy}px) scale(.04)`, opacity: 0, borderRadius: '50%' }], { duration: 560, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
    setTimeout(() => { bi.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.3,1.5,.5,1)' }); }, 470);
    undoFrom = { kind: 'send', r: b, src: c.src }; return 560;
  }
  if (dir === 'out-left') {
    const from = el._dx || 0; el.style.transition = 'none';
    el.animate([{ transform: `translateX(${from}px) rotate(${from * .06}deg)`, opacity: 1 }, { transform: `translateX(${-a.width * 1.15}px) rotate(-16deg)`, opacity: 0 }], { duration: 360, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'forwards' });
    undoFrom = { kind: 'dismiss' }; return 360;
  }
  if (dir === 'out-down') {
    const clk = el.querySelector('[data-act="ac-snooze"]'); if (!clk) return 0;
    const b = clk.getBoundingClientRect(), [ax, ay] = mid(a), [bx, by] = mid(b);
    el.style.transition = 'none'; el.style.transformOrigin = `${bx - a.left}px ${by - a.top}px`;
    el.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(.04)', opacity: 0, borderRadius: '200px' }], { duration: 520, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
    const ghost = document.createElement('div'); ghost.className = 'm-clk'; ghost.innerHTML = ic('clock', 18); Object.assign(ghost.style, { left: (bx - 15) + 'px', top: (by - 15) + 'px' }); document.body.append(ghost);
    ghost.animate([{ transform: 'rotate(0) scale(1)', opacity: 1 }, { transform: 'rotate(360deg) scale(1.15)', opacity: 1, offset: .7 }, { transform: 'rotate(360deg) scale(.8)', opacity: 0 }], { duration: 560, delay: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' }).onfinish = () => ghost.remove();
    void ax; void ay; return 520;
  }
  return 0;
};
// undo bar: a send grows out of the app bubble, a dismiss shows its reasons right under the stack
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
  if (!(n instanceof HTMLElement) || !n.classList.contains('undo-bar') || RM()) return;
  if (n.classList.contains('k-dismiss')) { const nav = $('.ac-nav'), st = $('.ac-stage'); if (nav && st) { const r = nav.getBoundingClientRect(), s2 = st.getBoundingClientRect(); n.classList.add('m-under'); n.style.top = (r.bottom + 6) + 'px'; n.style.left = (s2.left + s2.width / 2) + 'px'; } return; }
  if (n.classList.contains('k-send') && undoFrom?.kind === 'send') { const b = undoFrom.r, r = n.getBoundingClientRect(); n.style.animation = 'none'; n.animate([{ transform: `translate(calc(-50% + ${b.left + b.width / 2 - (r.left + r.width / 2)}px), ${b.top + b.height / 2 - (r.top + r.height / 2)}px) scale(.12)`, opacity: 0 }, { transform: 'translateX(-50%)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.3,1.25,.5,1)' }); }
  undoFrom = null;
}))).observe(document.body, { childList: true });
// 43 B · drag a card left to dismiss (90 px threshold, tilt .06°/px); anything less springs back
document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.acard'); if (!card || e.button !== 0 || e.target.closest('button, textarea, input, a, .ac-link, .ac-body, code')) return;
  const x0 = e.clientX, y0 = e.clientY; let dx = 0, on = false;
  const move = (ev) => { const mx = ev.clientX - x0; if (!on) { if (Math.abs(mx) < 6 || Math.abs(ev.clientY - y0) > Math.abs(mx)) return; on = true; card.setPointerCapture(e.pointerId); card.classList.add('m-drag'); } dx = Math.min(40, mx); card.style.transform = `translateX(${dx}px) rotate(${dx * .06}deg)`; card.style.setProperty('--dd', Math.min(1, Math.max(0, -dx / 90)).toFixed(2)); };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (!on) return; card.classList.remove('m-drag');
    if (dx < -90) { card._dx = dx; card.style.transform = ''; J.act['ac-dismiss']({ dataset: { c: card.dataset.card } }); }
    else { const t = card.style.transform; card.style.transform = ''; card.animate([{ transform: t }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' }); card.style.removeProperty('--dd'); } };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
});
// 44 B · the added sentence types in at 40 ms per character, the tag pops DRAFT → UPDATED
let typedKey = '';
function typeUpdate() {
  const mk = document.querySelector('.acard .ac-body mark'); if (!mk) { typedKey = ''; return; }
  const key = mk.closest('.acard').dataset.card + mk.textContent; if (key === typedKey) return; typedKey = key;
  const tag = mk.closest('.acard').querySelector('.ac-tag.up'); if (RM()) return;
  const full = mk.textContent; mk.textContent = ''; mk.classList.add('m-typing'); let i = 0;
  if (tag) { tag.style.visibility = 'hidden'; }
  const step = () => { if (!mk.isConnected) return; i++; mk.textContent = full.slice(0, i); if (i < full.length) setTimeout(step, 40); else { mk.classList.remove('m-typing'); if (tag) { tag.style.visibility = ''; tag.animate([{ transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: .6 }, { transform: 'none' }], { duration: 220, easing: 'ease-out' }); } } };
  setTimeout(step, 120);
}
function snzPill() { if (!J._snzNew) return; const p = document.querySelector(`.snz-pill[data-c="${J._snzNew}"]`); J._snzNew = null; if (p) A(p, [{ opacity: 0, transform: 'scale(.6) rotate(-90deg)' }, { opacity: 1, transform: 'none' }], { duration: 400, easing: 'cubic-bezier(.3,1.4,.5,1)' }); }

/* ---------- boot: re-run brand after every full render ---------- */
const _render = J.render; J.render = (anim) => { _render(anim); brand(); };
const _refresh = J.refresh; J.refresh = () => { _refresh(); brand(); };
brand();
})();
