// Keep frames / native Tauri child webviews mounted outside the workspace render cycle so drafts and scroll survive.
import { J } from '../core.js';
import { on } from '../brain.js';

const BLOCKED_HOSTS = [
  'google.', 'duckduckgo.com', 'bing.com', 'youtube.com', 'youtu.be',
  'github.com', 'gitlab.com', 'x.com', 'twitter.com', 'linkedin.com',
  'instagram.com', 'facebook.com', 'reddit.com', 'mail.google.com',
  'outlook.office.com', 'outlook.live.com', 'notion.so', 'figma.com',
];
const isEmbedBlocked = (host) => BLOCKED_HOSTS.some((h) => host === h || host.endsWith('.' + h) || (h.endsWith('.') && host.includes(h)));
const tauriCore = () => globalThis.__TAURI__?.core;
const tauriEvent = () => globalThis.__TAURI__?.event;
const useNativeWebview = () => !!(globalThis.__TAURI_INTERNALS__ && tauriCore());

const sheet = document.createElement('dialog');
sheet.className = 'stage-browser';
sheet.setAttribute('aria-label', 'Browser');
sheet.innerHTML = `<div class="b3-sheet"><div class="b3-bar">
  ${J.ic('browser', 16)}<strong>Browser</strong><div class="b3-tabs"></div>
  <button class="btn sm" aria-label="New tab" title="New tab">+</button>
  <button class="btn sm" aria-label="Close browser">Esc ×</button></div>
  <form class="b3-bar">
    <button type="button" class="btn sm" data-b3="back" title="Back" aria-label="Back">←</button>
    <button type="button" class="btn sm" data-b3="forward" title="Forward" aria-label="Forward">→</button>
    <button type="button" class="btn sm" data-b3="reload" title="Reload tab" aria-label="Reload tab">${J.ic('refresh', 13)}</button>
    <input class="inp sp" aria-label="Browser URL" placeholder="Search or enter an address" autocomplete="off">
    <button class="btn sm p">Go</button>
    <button type="button" class="btn sm" data-b3="ext">Open externally ↗</button>
  </form>
  <div class="b3-empty">${useNativeWebview()
    ? 'Enter a web address or search above to browse directly inside Tandem.'
    : 'Enter a web address or search above. Search engines (Google, DuckDuckGo) block embedded previews, so they open in your browser.'}</div>
  <div class="b3-viewport" hidden></div>
  <div class="b3-blocked" hidden><div class="b3-blocked-card">
    ${J.ic('browser', 26)}
    <h3></h3>
    <p>This site blocks embedded preview inside Tandem (X-Frame-Options / CSP). Open it in your system browser to search and browse normally.</p>
    <div class="row" style="justify-content:center;gap:8px;margin-top:12px">
      <button type="button" class="btn p" data-b3="ext-card">Open in browser ↗</button>
    </div>
  </div></div></div>`;
document.body.append(sheet);
const bar = sheet.querySelector('.b3-tabs');
const input = sheet.querySelector('input');
const empty = sheet.querySelector('.b3-empty');
const viewport = sheet.querySelector('.b3-viewport');
const blocked = sheet.querySelector('.b3-blocked');
const blockedTitle = blocked.querySelector('h3');
const tabs = [];
let active;
let nextTabId = 1;
let boundsRaf = 0;

function viewportBounds() {
  const r = viewport.getBoundingClientRect();
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.max(1, Math.round(r.width)),
    height: Math.max(1, Math.round(r.height)),
  };
}

function invokeNative(cmd, args) {
  const core = tauriCore();
  if (!core) return Promise.reject(new Error('Tauri core unavailable'));
  return core.invoke(cmd, args);
}

function syncNativeBounds() {
  if (!useNativeWebview() || !sheet.open || !active?.nativeLoaded || viewport.hidden) return;
  if (boundsRaf) cancelAnimationFrame(boundsRaf);
  boundsRaf = requestAnimationFrame(() => {
    boundsRaf = 0;
    if (!sheet.open || !active?.nativeLoaded || viewport.hidden) return;
    invokeNative('browser_bounds', { id: active.id, ...viewportBounds() }).catch(() => {});
  });
}

if (typeof ResizeObserver === 'function') {
  new ResizeObserver(syncNativeBounds).observe(viewport);
}
window.addEventListener('resize', syncNativeBounds);

if (useNativeWebview() && tauriEvent()?.listen) {
  tauriEvent().listen('browser:nav', ({ payload }) => {
    if (!payload?.id || !payload?.url) return;
    const tab = tabs.find((t) => t.id === payload.id);
    if (!tab) return;
    try {
      const parsed = new URL(payload.url);
      tab.url = parsed.href;
      tab.extUrl = parsed;
      tab.host = parsed.hostname;
      tab.button.textContent = parsed.hostname || 'Tab';
      if (tab === active && document.activeElement !== input) {
        tab.draft = parsed.href;
        input.value = parsed.href;
      }
    } catch { /* ignore non-URL transitions */ }
  }).catch(() => {});

  tauriEvent().listen('browser:new-tab', ({ payload }) => {
    if (!payload?.url) return;
    openBrowserSheet(payload.url);
  }).catch(() => {});
}

async function openExternal(url) {
  if (!url) return;
  const core = tauriCore();
  if (!core) return window.open(url.href, '_blank', 'noopener,noreferrer');
  try { await core.invoke('sidecar_send', { msg: { type: 'open_link', url: url.href } }); }
  catch { empty.textContent = 'Could not open this address externally.'; empty.hidden = false; }
}

J.openLink = (url) => { if (/^https?:\/\//.test(url || '')) return openExternal(new URL(url)); };

function select(tab) {
  active = tab;
  input.value = tab.draft;
  input.setCustomValidity('');
  if (useNativeWebview()) {
    const showNative = sheet.open && !!tab.nativeLoaded;
    empty.hidden = !!tab.nativeLoaded;
    blocked.hidden = true;
    viewport.hidden = !showNative;
    for (const t of tabs) {
      t.frame.hidden = true;
      t.button.setAttribute('aria-pressed', String(t === tab));
    }
    if (showNative) {
      requestAnimationFrame(() => {
        if (sheet.open && active === tab && tab.nativeLoaded) {
          invokeNative('browser_show', { id: tab.id, ...viewportBounds() }).catch(() => {});
        }
      });
    } else {
      invokeNative('browser_hide_all').catch(() => {});
    }
  } else {
    const isBlocked = !!tab.blocked;
    empty.hidden = !!tab.url || isBlocked;
    blocked.hidden = !isBlocked;
    viewport.hidden = true;
    if (isBlocked) blockedTitle.textContent = tab.label || tab.host || 'Site blocks embedding';
    for (const t of tabs) {
      t.frame.hidden = t !== tab || !t.url || !!t.blocked;
      t.button.setAttribute('aria-pressed', String(t === tab));
    }
  }
  tab.button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  input.focus();
}

function add() {
  const item = document.createElement('div');
  item.innerHTML = '<button class="b3-tab-select">Blank tab</button><button aria-label="Close tab">×</button>';
  const frame = document.createElement('iframe');
  frame.className = 'b3-frame';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.referrerPolicy = 'no-referrer';
  frame.hidden = true;
  empty.parentNode.append(frame);
  bar.append(item);
  const tab = {
    id: `t${nextTabId++}`,
    frame,
    button: item.firstChild,
    url: '',
    draft: '',
    host: '',
    label: '',
    blocked: false,
    nativeLoaded: false,
  };
  tabs.push(tab);
  tab.button.onclick = () => select(tab);
  item.lastChild.onclick = () => {
    const index = tabs.indexOf(tab);
    tabs.splice(index, 1);
    item.remove();
    frame.remove();
    if (useNativeWebview() && tab.nativeLoaded) invokeNative('browser_close', { id: tab.id }).catch(() => {});
    if (!tabs.length) add();
    else if (active === tab) select(tabs[Math.min(index, tabs.length - 1)]);
  };
  select(tab);
}

function address(value) {
  const raw = value.trim();
  if (!raw) return;
  try {
    const isSearch = !/^https?:\/\//i.test(raw) && !/^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#]|$)/i.test(raw) && !/^[a-z][\w+.-]*:/i.test(raw);
    const url = new URL(/^https?:\/\//i.test(raw) ? raw :
      !isSearch && !/^[a-z][\w+.-]*:/i.test(raw) ? 'https://' + raw :
      isSearch ? 'https://duckduckgo.com/?q=' + encodeURIComponent(raw) : raw);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      return { url, isSearch, query: isSearch ? raw : '' };
    }
  } catch { /* Show the same message for malformed addresses. */ }
  input.setCustomValidity('Use a valid HTTP or HTTPS address without credentials.');
  input.reportValidity();
}

function navigate() {
  const parsed = address(input.value);
  if (!parsed) return;
  const { url, isSearch, query } = parsed;
  active.url = active.draft = isSearch ? query : url.href;
  active.host = url.hostname;
  active.label = isSearch ? `Search: ${query}` : url.hostname;
  active.button.textContent = isSearch ? query.slice(0, 22) : url.hostname;
  active.extUrl = url;

  if (useNativeWebview()) {
    active.blocked = false;
    active.nativeLoaded = true;
    const target = active;
    empty.hidden = true;
    blocked.hidden = true;
    viewport.hidden = false;
    requestAnimationFrame(() => {
      if (!sheet.open || active !== target) return;
      invokeNative('browser_navigate', {
        id: target.id,
        url: url.href,
        ...viewportBounds(),
      }).catch((err) => {
        console.warn('[browser] native child webview failed, falling back:', err);
        target.nativeLoaded = false;
        viewport.hidden = true;
        if (isSearch || isEmbedBlocked(url.hostname)) {
          target.blocked = true;
          target.frame.hidden = true;
          blockedTitle.textContent = target.label || target.host || 'Site blocks embedding';
          blocked.hidden = false;
        } else {
          target.blocked = false;
          target.frame.title = url.hostname;
          target.frame.src = url.href;
          target.frame.hidden = false;
        }
      });
    });
    return;
  }

  if (isSearch || isEmbedBlocked(url.hostname)) {
    active.blocked = true;
    active.frame.removeAttribute('src');
  } else {
    active.blocked = false;
    active.frame.title = url.hostname;
    active.frame.src = url.href;
  }
  select(active);
}

input.oninput = () => { input.setCustomValidity(''); active.draft = input.value; };
sheet.querySelector('form').onsubmit = (e) => { e.preventDefault(); navigate(); };
sheet.querySelector('[aria-label="New tab"]').onclick = add;
sheet.querySelector('[aria-label="Close browser"]').onclick = () => sheet.close();
sheet.addEventListener('close', () => {
  if (useNativeWebview()) invokeNative('browser_hide_all').catch(() => {});
});
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) sheet.close();
});
sheet.querySelector('[data-b3="back"]').onclick = () => {
  if (!active) return;
  if (useNativeWebview() && active.nativeLoaded) invokeNative('browser_action', { id: active.id, action: 'back' }).catch(() => {});
};
sheet.querySelector('[data-b3="forward"]').onclick = () => {
  if (!active) return;
  if (useNativeWebview() && active.nativeLoaded) invokeNative('browser_action', { id: active.id, action: 'forward' }).catch(() => {});
};
sheet.querySelector('[data-b3="reload"]').onclick = () => {
  if (!active) return;
  if (useNativeWebview() && active.nativeLoaded) {
    invokeNative('browser_action', { id: active.id, action: 'reload' }).catch(() => {});
    return;
  }
  if (!active.url || active.blocked) return;
  active.frame.src = active.frame.src;
};
sheet.querySelector('[data-b3="ext"]').onclick = () => {
  const parsed = address(input.value);
  if (parsed) openExternal(parsed.url);
};
sheet.querySelector('[data-b3="ext-card"]').onclick = () => {
  if (active?.extUrl) openExternal(active.extUrl);
  else {
    const parsed = address(input.value);
    if (parsed) openExternal(parsed.url);
  }
};
sheet.addEventListener('keydown', (e) => e.stopPropagation());

export function openBrowserSheet(value = '') {
  if (!sheet.open) sheet.showModal();
  if (!active || (value && active.draft)) add();
  else select(active);
  if (value) { input.value = value; navigate(); }
}
J.act['open-browser'] = () => openBrowserSheet();
on('stage.open', (data) => {
  if (data && data.mode === 'browser') openBrowserSheet(data.url || '');
});
on('browser.dom', (data) => {
  if (!data || !active || !useNativeWebview() || !active.nativeLoaded) return;
  invokeNative('browser_dom', {
    id: active.id,
    action: data.action || '',
    text: data.text || null,
    selector: data.selector || null,
    field: data.field || null,
    value: data.value || null,
  }).catch(() => {});
});
