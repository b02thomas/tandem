// Orca-inspired in-app update card for Tandem.
// Listens to window.__tandemUpdateStatus(msg) emitted by desktop/src/main.rs
// and invokes Tauri's `app_update` command when the user starts or installs an update.

const TIP_KEY = 'tandem.update.reassuranceSeen';
const DEFAULT_RELEASES_URL = 'https://github.com/b02thomas/tandem/releases';

const ICONS = {
  dl: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  warn: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>',
  err: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg>',
  minus: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  x: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  ext: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function hasSeenTip() {
  try { return localStorage.getItem(TIP_KEY) === '1'; } catch { return false; }
}
function markTipSeen() {
  try { localStorage.setItem(TIP_KEY, '1'); } catch { /* ignore */ }
}

function invokeUpdate(install) {
  const core = globalThis.__TAURI__?.core;
  if (!core) return Promise.resolve();
  return core.invoke('app_update', { install: !!install }).catch((err) => {
    console.warn('app_update failed', err);
  });
}

function openExternal(url) {
  try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* ignore */ }
}

export function initAppUpdates(J) {
  if (document.getElementById('tu-stack')) return;

  const stack = document.createElement('div');
  stack.id = 'tu-stack';
  stack.className = 'tu-stack is-hidden';
  stack.setAttribute('role', 'complementary');
  stack.setAttribute('aria-live', 'polite');
  stack.tabIndex = -1;
  document.body.append(stack);

  const pill = document.createElement('button');
  pill.id = 'tu-pill';
  pill.type = 'button';
  pill.className = 'tu-pill';

  const attachPill = () => {
    const side = document.getElementById('side');
    if (!side) return;
    if (pill.parentElement === side) return;
    const foot = side.querySelector('.side-f');
    if (foot) side.insertBefore(pill, foot);
    else side.append(pill);
  };
  attachPill();

  const st = {
    phase: 'idle', // idle | none | available | downloading | ready | installed | page | error | off
    version: '',
    percent: 0,
    error: '',
    releaseUrl: DEFAULT_RELEASES_URL,
    page: false,
    collapsed: false,
    manual: false,
    hideTimer: null,
  };

  const activeRunCount = () => {
    const runs = J?.runs;
    if (!Array.isArray(runs)) return 0;
    return runs.filter((r) => r && (r.status === 'running' || r.state === 'running')).length;
  };

  const clearHide = () => {
    if (st.hideTimer) { clearTimeout(st.hideTimer); st.hideTimer = null; }
  };

  const collapse = () => {
    st.collapsed = true;
    render();
  };

  const restore = () => {
    st.collapsed = false;
    render();
  };

  pill.addEventListener('click', restore);

  stack.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      collapse();
    }
  });

  stack.addEventListener('click', (e) => {
    const act = e.target.closest('[data-tu]')?.dataset.tu;
    if (!act) return;
    if (act === 'close' || act === 'later') collapse();
    else if (act === 'tip-close') { markTipSeen(); render(); }
    else if (act === 'notes') openExternal(st.releaseUrl);
    else if (act === 'install') {
      st.collapsed = false;
      st.phase = st.page ? 'page' : 'downloading';
      st.percent = 0;
      render();
      invokeUpdate(true);
    } else if (act === 'retry') {
      st.phase = 'downloading';
      st.percent = 0;
      render();
      invokeUpdate(true);
    } else if (act === 'dismiss') {
      st.phase = 'idle';
      st.collapsed = false;
      render();
    }
  });

  function renderPill() {
    attachPill();
    const show = st.collapsed && ['available', 'downloading', 'ready', 'error'].includes(st.phase);
    pill.classList.toggle('is-show', show);
    if (!show) return;
    const isErr = st.phase === 'error';
    const isReady = st.phase === 'ready';
    const icoCls = isErr ? 'is-red' : isReady ? 'is-green' : '';
    const ico = isErr ? ICONS.err : isReady ? ICONS.check : ICONS.dl;
    const title = isErr
      ? 'Update fehlgeschlagen'
      : isReady
        ? 'Neustart bereit'
        : st.phase === 'downloading'
          ? `Lädt v${st.version || '…'}`
          : `Update v${st.version || ''}`;
    const sub = st.phase === 'downloading' ? `${st.percent}%` : isReady ? 'Tippen zum Start' : 'Öffnen';
    const bar = st.phase === 'downloading' ? `<div class="tu-pill-bar"><i style="width:${st.percent}%"></i></div>` : '';
    pill.innerHTML = `<span class="tu-ico ${icoCls}" style="width:24px;height:24px">${ico}</span><span class="tu-pill-tx"><b>${esc(title)}</b><small>${esc(sub)}</small>${bar}</span>`;
  }

  function render() {
    renderPill();
    const visible = !st.collapsed && ['available', 'downloading', 'ready', 'installed', 'page', 'error', 'none', 'off'].includes(st.phase);
    stack.classList.toggle('is-hidden', !visible);
    if (!visible) {
      stack.innerHTML = '';
      return;
    }

    let html = '';
    const showTip = !hasSeenTip() && (st.phase === 'available' || st.phase === 'downloading') && !st.page;
    if (showTip) {
      html += `<div class="tu-tip"><button type="button" class="tu-close" data-tu="tip-close" aria-label="Hinweis ausblenden">${ICONS.x}</button>Laufende Agent-Sessions und deine offenen Chats gehen beim Update nicht verloren.</div>`;
    }

    if (st.phase === 'available') {
      const ver = esc(st.version || 'neu');
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="close" aria-label="Minimieren">${ICONS.x}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico">${ICONS.dl}</span>
            <div>
              <div class="tu-title">Update verfügbar</div>
              <div class="tu-meta">Tandem v${ver}</div>
            </div>
          </div>
          <p class="tu-text">${st.page ? 'Diese Linux-Installation wird über deinen Paketmanager oder die Releases-Seite aktualisiert.' : 'Die neue Version ist bereit. Du kannst sie im Hintergrund laden und anschließend neu starten.'}</p>
          <button type="button" class="tu-link" data-tu="notes">Release notes</button>
          <div class="tu-actions">
            <button type="button" class="tu-btn is-ghost" data-tu="later">Später</button>
            <button type="button" class="tu-btn is-accent" data-tu="install">${st.page ? `${ICONS.ext} Öffnen` : 'Update'}</button>
          </div>
        </div>
      </div>`;
    } else if (st.phase === 'downloading') {
      const pct = Math.max(0, Math.min(100, Math.round(st.percent || 0)));
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="close" aria-label="In Sidebar minimieren">${ICONS.minus}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico">${ICONS.dl}</span>
            <div>
              <div class="tu-title">Update wird geladen</div>
              <div class="tu-meta">Tandem v${esc(st.version || '…')}</div>
            </div>
          </div>
          <p class="tu-text">Signatur wird nach dem Download geprüft. Du kannst normal weiterarbeiten.</p>
          <div class="tu-progress">
            <div class="tu-bar"><i style="width:${pct}%"></i></div>
            <div class="tu-bar-meta"><span>Downloading…</span><span>${pct}%</span></div>
          </div>
        </div>
      </div>`;
    } else if (st.phase === 'ready' || st.phase === 'installed') {
      const running = activeRunCount();
      const guard = running > 0
        ? `<div class="tu-guard">${ICONS.warn}<span>${running} aktive${running === 1 ? 'r' : ''} Task${running === 1 ? '' : 's'} läuft noch. Tandem startet automatisch neu, sobald das Update fertig installiert ist.</span></div>`
        : '';
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="close" aria-label="Minimieren">${ICONS.minus}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico ${running > 0 ? 'is-amber' : 'is-green'}">${running > 0 ? ICONS.warn : ICONS.check}</span>
            <div>
              <div class="tu-title">${st.phase === 'installed' ? 'Wird neu gestartet…' : 'Bereit zum Installieren'}</div>
              <div class="tu-meta">Tandem v${esc(st.version || '')}</div>
            </div>
          </div>
          ${guard || `<p class="tu-text">${st.phase === 'installed' ? 'Tandem startet in Kürze automatisch neu.' : 'Download abgeschlossen und Signatur verifiziert.'}</p>`}
        </div>
      </div>`;
    } else if (st.phase === 'page') {
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="dismiss" aria-label="Schließen">${ICONS.x}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico">${ICONS.ext}</span>
            <div>
              <div class="tu-title">Download-Seite geöffnet</div>
              <div class="tu-meta">Tandem v${esc(st.version || '')}</div>
            </div>
          </div>
          <p class="tu-text">Installiere die neue Version wie bisher über dein Paket oder den Download.</p>
        </div>
      </div>`;
    } else if (st.phase === 'error') {
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="close" aria-label="Minimieren">${ICONS.x}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico is-red">${ICONS.err}</span>
            <div>
              <div class="tu-title">Update fehlgeschlagen</div>
              <div class="tu-meta">${esc((st.error || 'Unbekannter Fehler').slice(0, 60))}</div>
            </div>
          </div>
          <div class="tu-actions">
            <button type="button" class="tu-btn is-ghost" data-tu="notes">${ICONS.ext} GitHub</button>
            <button type="button" class="tu-btn is-primary" data-tu="retry">Erneut</button>
          </div>
        </div>
      </div>`;
    } else if (st.phase === 'none' || st.phase === 'off') {
      html += `<div class="tu-card">
        <button type="button" class="tu-close" data-tu="dismiss" aria-label="Schließen">${ICONS.x}</button>
        <div class="tu-body">
          <div class="tu-head">
            <span class="tu-ico is-green">${ICONS.check}</span>
            <div>
              <div class="tu-title">${st.phase === 'off' ? 'Updates deaktiviert' : 'Du bist aktuell'}</div>
              <div class="tu-meta">${st.phase === 'off' ? 'UPDATES_ENABLED = false' : 'Keine neue Version'}</div>
            </div>
          </div>
        </div>
      </div>`;
    }

    stack.innerHTML = html;
  }

  function applyStatus(msg) {
    if (!msg || typeof msg !== 'object') return;
    clearHide();
    const s = String(msg.state || '');
    if (msg.version) st.version = String(msg.version);
    if (typeof msg.page === 'boolean') st.page = msg.page;
    if (msg.releaseUrl) st.releaseUrl = String(msg.releaseUrl);
    if (typeof msg.percent === 'number' && Number.isFinite(msg.percent)) st.percent = msg.percent;
    if (msg.error) st.error = String(msg.error);

    if (s === 'available') {
      st.phase = 'available';
      st.collapsed = false;
    } else if (s === 'downloading') {
      st.phase = 'downloading';
    } else if (s === 'installed') {
      st.phase = 'installed';
      st.collapsed = false;
    } else if (s === 'ready') {
      st.phase = 'ready';
    } else if (s === 'page') {
      st.phase = 'page';
      st.hideTimer = setTimeout(() => { st.phase = 'idle'; render(); }, 5000);
    } else if (s === 'error') {
      // Only surface check errors on manual checks or while actively downloading/updating.
      const showError = st.manual || !!msg.manual || st.phase === 'downloading' || st.phase === 'error' || st.phase === 'available';
      if (!showError) { st.manual = false; return; }
      st.phase = 'error';
    } else if (s === 'none' || s === 'off') {
      if (!st.manual && !msg.manual) return;
      st.phase = s;
      st.hideTimer = setTimeout(() => { st.phase = 'idle'; render(); }, 3000);
    }
    st.manual = false;
    render();
  }

  globalThis.__tandemUpdateStatus = applyStatus;
  globalThis.__tandemUpdateCheck = (manual = true) => {
    st.manual = manual;
    return invokeUpdate(false);
  };
  globalThis.__tandemUpdateDemo = (state = 'available', version = '0.2.16') => {
    applyStatus({ state, version, manual: true, percent: state === 'downloading' ? 54 : 0 });
  };
}
