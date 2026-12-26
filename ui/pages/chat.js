import { openBrowserSheet } from "./browser.js";
// Agent Chat: one thread per agent; sending goes through chat.send, the reply arrives from the brain.
import { J } from '../core.js';
import { apply, on, read, refresh, request, watch } from '../brain.js';
import { renderMarkdownHtml } from '../markdown.js';

const { ic, esc, $ } = J;

// Messages per agent, from the brain (entity `message`).
Object.defineProperty(J, 'threads', { get: () => Object.groupBy(read('message'), (m) => m.agent) });
J.typing = null;
J.chatStreams = Object.create(null);
J.chatRunThreads = Object.create(null);
const CHAT_RUN_META = Object.create(null); // threadId -> { startedAt, steps: [{tool, label, result, status}], currentLabel, echo, echoFail, askCardId, expanded }
let chatTimer = 0;
let chatStickBottom = true;

function formatElapsed(ms) {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec} s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatStepLabel(data) {
  const rawLabel = typeof data?.label === 'string' ? data.label.trim() : '';
  if (rawLabel && !/^(mcp__|fs_|shell\.|git\.|workspace_|mail_|calendar_|tasks_|web_|agent_)/.test(rawLabel)) {
    return rawLabel;
  }
  const rawTool = String(data?.tool || data?.name || data?.step || rawLabel || '').replace(/^mcp__[^_]+__/, '').trim();
  if (!rawTool) return J.t('Arbeitet …', 'Working …');
  const norm = rawTool.replace(/[-.]/g, '_').toLowerCase();
  const args = (data?.args && typeof data.args === 'object') ? data.args : {};
  const clip = (v, max = 38) => {
    const s = String(v || '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };
  const shortPath = (v) => {
    const s = String(v || '').replace(/^\/scope\/\d+\//, '').trim();
    const parts = s.split('/').filter(Boolean);
    return parts.length > 3 ? `…/${parts.slice(-2).join('/')}` : clip(s, 42);
  };
  if (['shell_run', 'command_execution', 'bash', 'exec'].includes(norm)) {
    const cmd = clip(args.command || args.cmd, 40);
    return cmd ? `Terminal: ${cmd}` : J.t('Terminal-Befehl ausführen', 'Running terminal command');
  }
  if (['fs_read', 'read_file'].includes(norm)) {
    const p = shortPath(args.file_path || args.path);
    return p ? J.t(`Liest ${p}`, `Reading ${p}`) : J.t('Datei lesen', 'Reading file');
  }
  if (['fs_list', 'ls', 'list_directory'].includes(norm)) {
    const p = shortPath(args.path || args.dir);
    return p && p !== '.' ? J.t(`Prüft Ordner ${p}`, `Checking folder ${p}`) : J.t('Ordner prüfen', 'Checking folder');
  }
  if (['fs_search', 'grep', 'grep_search', 'workspace_search_files'].includes(norm)) {
    const q = clip(args.query || args.pattern, 32);
    return q ? J.t(`Sucht „${q}“`, `Searching “${q}”`) : J.t('Dateien durchsuchen', 'Searching files');
  }
  if (['fs_glob', 'glob'].includes(norm)) {
    const pat = clip(args.pattern, 28);
    return pat ? J.t(`Findet Dateien (${pat})`, `Finding files (${pat})`) : J.t('Dateien suchen', 'Finding files');
  }
  if (['fs_write', 'write_file', 'create_file'].includes(norm)) {
    const p = shortPath(args.file_path || args.path);
    return p ? J.t(`Schreibt ${p}`, `Writing ${p}`) : J.t('Datei schreiben', 'Writing file');
  }
  if (['fs_edit', 'edit_file', 'edit', 'replace'].includes(norm)) {
    const p = shortPath(args.file_path || args.path);
    return p ? J.t(`Bearbeitet ${p}`, `Editing ${p}`) : J.t('Datei bearbeiten', 'Editing file');
  }
  if (['web_search', 'google_web_search'].includes(norm)) {
    const q = clip(args.query || args.q, 34);
    return q ? J.t(`Websuche: ${q}`, `Web search: ${q}`) : J.t('Im Web suchen', 'Searching web');
  }
  if (norm === 'web_fetch') {
    const u = clip(args.url, 36);
    return u ? J.t(`Lädt ${u}`, `Loading ${u}`) : J.t('Webseite laden', 'Loading page');
  }
  if (norm === 'git_status') return J.t('Git-Status prüfen', 'Checking git status');
  if (norm === 'git_diff') return J.t('Git-Änderungen prüfen', 'Checking git diff');
  if (norm === 'workspace_list_projects') return J.t('Projekte prüfen', 'Checking projects');
  if (norm === 'workspace_list_cards') return J.t('Freigaben prüfen', 'Checking approvals');
  const nice = rawTool.replace(/[._-]+/g, ' ').trim();
  return nice ? nice[0].toUpperCase() + nice.slice(1) : J.t('Arbeitet …', 'Working …');
}

function ensureChatMeta(threadId, label) {
  if (!CHAT_RUN_META[threadId]) {
    CHAT_RUN_META[threadId] = {
      startedAt: Date.now(),
      steps: [],
      currentLabel: label || J.t('Denkt nach …', 'Thinking …'),
      echo: '',
      echoFail: false,
      askCardId: null,
      expanded: false,
    };
  } else if (label) {
    CHAT_RUN_META[threadId].currentLabel = label;
  }
  if (!chatTimer) {
    chatTimer = setInterval(() => {
      const els = document.querySelectorAll('[data-fl-time]');
      if (!els.length && !Object.keys(CHAT_RUN_META).length) {
        clearInterval(chatTimer);
        chatTimer = 0;
        return;
      }
      els.forEach((el) => {
        const activeId = el.closest('[data-fl-run]')?.dataset.flRun;
        const meta = activeId ? CHAT_RUN_META[activeId] : null;
        if (meta) el.textContent = formatElapsed(Date.now() - meta.startedAt);
      });
    }, 500);
  }
  return CHAT_RUN_META[threadId];
}

function clearChatMeta(threadId) {
  delete CHAT_RUN_META[threadId];
  if (!Object.keys(CHAT_RUN_META).length && chatTimer) {
    clearInterval(chatTimer);
    chatTimer = 0;
  }
}

function hostOsLabel() {
  const plat = String(navigator?.userAgentData?.platform || navigator?.platform || navigator?.userAgent || '').toLowerCase();
  if (plat.includes('win')) return 'Windows';
  if (plat.includes('linux')) return 'Linux';
  return 'Mac';
}

function classifyStepMeta(s) {
  const isObj = s && typeof s === 'object';
  const rawLabel = isObj ? String(s.label || s.text || '') : String(s || '');
  const rawTool = isObj ? String(s.tool || '').replace(/^mcp__[^_]+__/, '').toLowerCase() : '';
  const st = isObj ? (s.status || 'done') : 'done';
  const res = isObj ? String(s.result || '') : '';
  let icon = 'terminal';
  if (st === 'fail') icon = 'alert';
  else if (/read|liest|file|doc/.test(rawTool + ' ' + rawLabel.toLowerCase())) icon = 'doc';
  else if (/search|grep|sucht|find/.test(rawTool + ' ' + rawLabel.toLowerCase())) icon = 'search';
  else if (/write|edit|schreibt|bearbeitet/.test(rawTool + ' ' + rawLabel.toLowerCase())) icon = 'pen';
  else if (/list|folder|ordner|project|projekt/.test(rawTool + ' ' + rawLabel.toLowerCase())) icon = 'folder';
  else if (/web|browser|mail|http/.test(rawTool + ' ' + rawLabel.toLowerCase())) icon = 'globe';
  const parts = rawLabel.split(/:\s+/);
  const verb = parts.length > 1 ? parts[0] : (rawLabel.split(' ')[0] || 'Schritt');
  const arg = parts.length > 1 ? parts.slice(1).join(': ') : rawLabel.slice(verb.length).trim();
  return { icon, verb, arg, label: rawLabel, res, st };
}

function renderStepRowsHtml(steps) {
  return steps.map((s) => {
    const m = classifyStepMeta(s);
    const cls = m.st === 'fail' ? 'fail' : m.st === 'run' ? 'run' : 'done';
    return `<div class="t3-entry xlog-row ${cls}">
      ${ic(m.icon, 12)}
      <span class="t3-v"><b>${esc(m.verb)}</b></span>
      ${m.arg ? `<span class="t3-arg">${esc(m.arg)}</span>` : '<span class="t3-arg"></span>'}
      ${m.res ? `<small class="t3-res">${esc(m.res)}</small>` : (m.st === 'run' ? `<small class="t3-res">${J.t('läuft …', 'running …')}</small>` : '')}
    </div>`;
  }).join('');
}

function renderT3SpinnerHtml(done = false, fail = false) {
  if (fail) return `<span class="t3-spin fail">${ic('alert', 13, 2)}</span>`;
  if (done) return `<span class="t3-spin done">${ic('check', 13, 2.2)}</span>`;
  return `<svg class="t3-spin" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-opacity=".22" stroke-width="1.8"/><path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
}

function renderFokuszeileHtml(threadId, meta) {
  const elapsed = formatElapsed(Date.now() - meta.startedAt);
  const total = meta.steps.length;
  const failedSteps = meta.steps.filter((s) => s.status === 'fail');
  const runningSteps = meta.steps.filter((s) => s.status === 'run');
  const visibleRail = meta.expanded
    ? meta.steps
    : [...failedSteps.slice(-2), ...runningSteps.slice(-1)];
  const countLabel = total
    ? `${total} ${total === 1 ? J.t('Schritt', 'step') : J.t('Schritte', 'steps')}`
    : J.t('Arbeitet', 'Working');
  return `<div class="t3-wrap xfl-wrap" data-fl-run="${esc(threadId)}">
    <div class="t3-head-row">
      <button type="button" class="t3-head" data-act="chat-live-steps" data-agent="${esc(threadId)}" aria-expanded="${meta.expanded ? 'true' : 'false'}">
        <span data-fl-spin>${renderT3SpinnerHtml(false, meta.echoFail)}</span>
        <span class="t3-shimmer" data-fl-lbl>${esc(meta.currentLabel || J.t('Denkt nach …', 'Thinking …'))}</span>
        <span data-fl-echo>${meta.echo ? `<span class="fl-echo ${meta.echoFail ? 'fail' : ''}">${meta.echoFail ? '✕' : '✓'} ${esc(meta.echo)}</span>` : ''}</span>
        <span class="sp"></span>
        <span class="t3-meta" data-fl-cnt>${esc(countLabel)}</span>
        <time class="t3-time" data-fl-time>${elapsed}</time>
        ${ic('chevd', 12)}
      </button>
    </div>
    <div class="t3-rail-wrap xlog ${visibleRail.length ? 'open' : ''}" data-fl-log><div><div class="t3-rail xlog-in">${renderStepRowsHtml(visibleRail)}</div></div></div>
  </div>`;
}

function patchFokuszeileDom(threadId) {
  const wrap = document.querySelector(`[data-fl-run="${CSS.escape(threadId)}"]`);
  const meta = CHAT_RUN_META[threadId];
  if (!wrap || !meta) return false;
  const spinEl = wrap.querySelector('[data-fl-spin]');
  if (spinEl) spinEl.innerHTML = renderT3SpinnerHtml(false, meta.echoFail);
  const lblEl = wrap.querySelector('[data-fl-lbl]');
  if (lblEl && lblEl.textContent !== meta.currentLabel) {
    lblEl.textContent = meta.currentLabel;
  }
  const echoEl = wrap.querySelector('[data-fl-echo]');
  if (echoEl) {
    echoEl.innerHTML = meta.echo
      ? `<span class="fl-echo ${meta.echoFail ? 'fail' : ''}">${meta.echoFail ? '✕' : '✓'} ${esc(meta.echo)}</span>`
      : '';
  }
  const total = meta.steps.length;
  const cntEl = wrap.querySelector('[data-fl-cnt]');
  if (cntEl) {
    cntEl.textContent = total
      ? `${total} ${total === 1 ? J.t('Schritt', 'step') : J.t('Schritte', 'steps')}`
      : J.t('Arbeitet', 'Working');
  }
  const btn = wrap.querySelector('[data-act="chat-live-steps"]');
  if (btn) btn.setAttribute('aria-expanded', meta.expanded ? 'true' : 'false');
  const failedSteps = meta.steps.filter((s) => s.status === 'fail');
  const runningSteps = meta.steps.filter((s) => s.status === 'run');
  const visibleRail = meta.expanded
    ? meta.steps
    : [...failedSteps.slice(-2), ...runningSteps.slice(-1)];
  const logWrap = wrap.querySelector('[data-fl-log]');
  if (logWrap) logWrap.classList.toggle('open', visibleRail.length > 0);
  const logIn = wrap.querySelector('[data-fl-log] .xlog-in');
  if (logIn) logIn.innerHTML = renderStepRowsHtml(visibleRail);
  const tm = wrap.querySelector('[data-fl-time]');
  if (tm) tm.textContent = formatElapsed(Date.now() - meta.startedAt);
  const m = $('#msgs');
  if (m && chatStickBottom) m.scrollTop = m.scrollHeight;
  return true;
}

function renderFoldedStepsHtml(steps, seconds = 0) {
  if (!Array.isArray(steps) || !steps.length) return '';
  const n = steps.length;
  const derivedSec = seconds || Number(steps[steps.length - 1]?.totalSeconds || 0);
  const dur = derivedSec ? formatElapsed(derivedSec * 1000) : '';
  const failedSteps = steps.filter((s) => s && typeof s === 'object' && s.status === 'fail');
  const label = dur
    ? J.t(`Work Log · ${n} ${n === 1 ? 'Schritt' : 'Schritte'}, ${dur}`, `Work Log · ${n} ${n === 1 ? 'step' : 'steps'}, ${dur}`)
    : J.t(`Work Log · ${n} ${n === 1 ? 'Schritt' : 'Schritte'}`, `Work Log · ${n} ${n === 1 ? 'step' : 'steps'}`);
  return `<div class="xth-done t3-done">
    <button type="button" class="xsum t3-sum" data-act="chat-fold-steps" aria-expanded="false">
      ${renderT3SpinnerHtml(true, failedSteps.length > 0)}
      <span>${label}</span>
      ${failedSteps.length ? `<span class="pill r" style="height:17px;font-size:10px">${failedSteps.length} Fehler</span>` : ''}
      ${ic('chevd', 12)}
    </button>
    <div class="xlog"><div><div class="t3-rail xlog-in">${renderStepRowsHtml(steps)}</div></div></div>
    ${failedSteps.length ? `<div class="t3-rail t3-fail-surfaced">${renderStepRowsHtml(failedSteps)}</div>` : ''}
  </div>`;
}

const AL_UI = { openSteer: null, outputs: new Map(), loading: new Set() };

function agentLaneIconHtml(it) {
  const h = String(it.harness || '').toLowerCase();
  if (it.source === 'tandem') {
    const ag = J.resolveAgent(it.agentId || 'main', 'main');
    return it.agentId === 'main' ? J.orbSvg(30) : J.avatar(ag, 30);
  }
  if (J.HARNESS_LOGO?.[h]) {
    return `<span class="al-ic ${esc(h)}">${J.harnessLogo(h, 17)}</span>`;
  }
  if (h === 'antigravity') {
    return `<span class="al-ic agy" title="Antigravity">${ic('sparkles', 15)}</span>`;
  }
  return `<span class="al-ic orca" title="Orca">${ic('cpu', 15)}</span>`;
}

function agentLaneStatusHtml(st) {
  if (st === 'running') return '<span class="dots" title="Läuft"><i></i><i></i><i></i></span><span class="pill a">Läuft</span>';
  if (st === 'waiting' || st === 'blocked') return `<span class="dot y"></span><span class="pill y">${st === 'blocked' ? 'Blockiert' : 'Wartet'}</span>`;
  if (st === 'failed') return `<span class="bad">${ic('x', 14, 2.4)}</span><span class="pill r">Fehler</span>`;
  return `<span class="end">${ic('check', 14, 2.4)}</span><span class="pill g">Fertig</span>`;
}

function agentLaneRowHtml(it, msgId) {
  const key = `${msgId || 'live'}:${it.id}`;
  const isSteer = AL_UI.openSteer === key;
  const output = AL_UI.outputs.get(key);
  const busy = AL_UI.loading.has(key);
  const srcTag = it.source === 'orca' ? 'Orca' : 'Tandem';
  const payload = `data-m="${esc(msgId || '')}" data-id="${esc(it.id)}" data-src="${esc(it.source)}" data-sid="${esc(it.sessionId || '')}" data-aid="${esc(it.agentId || '')}" data-rid="${esc(it.runId || '')}"`;
  return `<div class="al-row ${it.status === 'done' ? 'is-done' : ''}" data-al-row="${esc(it.id)}">
    <div class="al-main">
      ${agentLaneIconHtml(it)}
      <div class="grow">
        <div class="al-title"><b>${esc(it.name || 'Agent')}</b><span class="al-src ${esc(it.source)}">${srcTag}</span></div>
        <small>${esc(it.subtitle || '')}</small>
      </div>
      <span class="ix">
        ${agentLaneStatusHtml(it.status)}
      </span>
      <div class="al-acts">
        ${it.canSend !== false ? `<button type="button" class="btn xs ${isSteer ? 'p' : ''}" data-act="al-steer" ${payload} title="Nachricht senden / Steuern">${ic('send', 11)}Steuern</button>` : ''}
        ${it.canRead !== false ? `<button type="button" class="btn xs ghost" data-act="al-read" ${payload} ${busy ? 'disabled' : ''} title="Letzte Ausgabe lesen">${ic('eye', 12)}</button>` : ''}
        ${it.canStop ? `<button type="button" class="btn xs ghost al-stop" data-act="al-stop" ${payload} title="Lauf stoppen">${ic('x', 12)}</button>` : ''}
      </div>
    </div>
    ${isSteer ? `<div class="al-steer-box">
      <input type="text" class="inp" data-al-input="${esc(key)}" placeholder="Anweisung an ${esc(it.name || 'Agent')} senden …">
      <button type="button" class="btn sm p" data-act="al-send" ${payload}>Senden</button>
    </div>` : ''}
    ${output ? `<div class="al-out">${esc(output)}</div>` : ''}
  </div>`;
}

function agentLanesCardHtml(card, msgId) {
  const items = Array.isArray(card.items) ? card.items : [];
  const activeN = items.filter((x) => ['running', 'waiting', 'blocked'].includes(x.status)).length;
  return `<div class="al-card" data-al-card="${esc(msgId || '')}">
    <div class="al-head">
      <span class="al-head-ic">${ic('layers', 14)}</span>
      <div class="al-head-txt">
        <b>${esc(card.title || (activeN ? `${activeN} aktive Agenten` : 'Agenten · Tandem & Orca'))}</b>
        <small>${items.length} ${items.length === 1 ? 'Agent' : 'Agenten'} · ${card.orcaAvailable === false ? 'Tandem' : 'Tandem & Orca CLI'}</small>
      </div>
      ${activeN ? `<span class="pill a">${activeN} aktiv</span>` : '<span class="pill g">Bereit</span>'}
      <button type="button" class="btn xs ghost" data-act="al-refresh" data-m="${esc(msgId || '')}" title="Live-Status aktualisieren">${ic('refresh', 12)}</button>
    </div>
    <div class="al-list">
      ${items.length ? items.map((it) => agentLaneRowHtml(it, msgId)).join('') : '<div class="tiny muted" style="padding:10px 12px">Aktuell laufen keine Agenten.</div>'}
    </div>
  </div>`;
}

function renderParallelLanesHtml(runs) {
  if (!runs.length) return '';
  const items = runs.map((l) => {
    const ag = J.resolveAgent(l.agent, 'main');
    return {
      id: `tandem:${l.id}`,
      source: 'tandem',
      runId: l.id,
      agentId: ag.id,
      harness: ag.harness || 'tandem',
      name: ag.name,
      subtitle: l.note || l.name || '',
      status: l.status || 'running',
      canSend: true,
      canStop: ['running', 'waiting'].includes(l.status),
      canRead: true,
    };
  });
  return `<div class="xpl-group" data-par-lanes>${items.map((it) => agentLaneRowHtml(it, 'live')).join('')}</div>`;
}

J.act['al-steer'] = (el) => {
  const key = `${el.dataset.m || 'live'}:${el.dataset.id}`;
  AL_UI.openSteer = AL_UI.openSteer === key ? null : key;
  J.renderStage(true);
  if (AL_UI.openSteer === key) {
    setTimeout(() => {
      const inp = document.querySelector(`[data-al-input="${CSS.escape(key)}"]`);
      if (inp) {
        inp.focus();
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            inp.nextElementSibling?.click();
          }
        }, { once: true });
      }
    }, 20);
  }
};
J.act['al-send'] = async (el) => {
  const key = `${el.dataset.m || 'live'}:${el.dataset.id}`;
  const inp = document.querySelector(`[data-al-input="${CSS.escape(key)}"]`);
  const text = (inp?.value || '').trim();
  if (!text) { inp?.focus(); return; }
  el.disabled = true;
  try {
    await request('agents.live_send', {
      source: el.dataset.src,
      sessionId: el.dataset.sid || undefined,
      agentId: el.dataset.aid || undefined,
      text,
    });
    AL_UI.openSteer = null;
    J.toast({ kind: 'ok', title: 'Nachricht gesendet', body: `An ${el.dataset.src === 'orca' ? 'Orca-Agent' : 'Tandem-Agent'} übermittelt.` });
    await refresh('run', 'message');
    J.renderStage(true);
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Senden fehlgeschlagen', body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['al-read'] = async (el) => {
  const key = `${el.dataset.m || 'live'}:${el.dataset.id}`;
  if (AL_UI.outputs.has(key)) {
    AL_UI.outputs.delete(key);
    J.renderStage(true);
    return;
  }
  AL_UI.loading.add(key);
  J.renderStage(true);
  try {
    const res = await request('agents.live_read', {
      source: el.dataset.src,
      sessionId: el.dataset.sid || undefined,
      agentId: el.dataset.aid || undefined,
      runId: el.dataset.rid || undefined,
    });
    AL_UI.outputs.set(key, (res?.text || '').trim() || 'Keine Ausgabe vorhanden.');
  } catch (e) {
    AL_UI.outputs.set(key, `Fehler: ${e?.message || String(e)}`);
  } finally {
    AL_UI.loading.delete(key);
    J.renderStage(true);
  }
};
J.act['al-stop'] = async (el) => {
  el.disabled = true;
  try {
    await request('agents.live_stop', { source: el.dataset.src, runId: el.dataset.rid });
    J.toast({ kind: 'ok', title: 'Agent gestoppt' });
    await refresh('run', 'agent');
    J.renderStage(true);
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Stoppen fehlgeschlagen', body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['al-refresh'] = async (el) => {
  const msgId = el.dataset.m;
  el.disabled = true;
  try {
    const res = await request('agents.live_list', { includeDone: false });
    if (msgId) {
      const m = read('message').find((x) => x.id === msgId);
      if (m?.card?.kind === 'agent_lanes') {
        const activeN = Number(res?.activeCount || 0);
        await apply({
          entity: 'message', op: 'update', id: msgId,
          data: {
            card: {
              ...m.card,
              title: activeN ? `${activeN} aktive Agenten` : 'Agenten · Tandem & Orca',
              orcaAvailable: !!res?.orcaAvailable,
              activeCount: activeN,
              items: Array.isArray(res?.items) ? res.items : [],
            },
          },
        });
        await refresh('message');
      }
    }
    J.renderStage(true);
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Aktualisieren fehlgeschlagen', body: e?.message || String(e) });
  } finally {
    el.disabled = false;
  }
};
J.act['chat-live-agents'] = async () => {
  const id = current()?.id || 'main';
  try {
    const res = await request('agents.live_list', { includeDone: false });
    const items = Array.isArray(res?.items) ? res.items : [];
    const activeN = Number(res?.activeCount || 0);
    const now = new Date().toTimeString().slice(0, 5);
    const tid = THREAD_STATE.active[id];
    await apply({
      entity: 'message', op: 'insert',
      data: {
        id: 'msg_' + J.uid(), agent: id, who: id, t: now, text: '',
        ...(tid ? { thread_id: tid } : {}),
        card: {
          kind: 'agent_lanes',
          title: activeN ? `${activeN} aktive Agenten` : 'Agenten · Tandem & Orca',
          orcaAvailable: !!res?.orcaAvailable,
          activeCount: activeN,
          items,
        },
      },
    });
    await refresh('message');
    J.renderStage(true);
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Konnte Agenten nicht laden', body: e?.message || String(e) });
  }
};

J.act['chat-fold-steps'] = (el) => {
  const log = el.nextElementSibling;
  if (!log) return;
  const open = !log.classList.contains('open');
  log.classList.toggle('open', open);
  el.setAttribute('aria-expanded', String(open));
};
J.act['chat-live-steps'] = (el) => {
  const aid = el.dataset.agent;
  const meta = aid ? CHAT_RUN_META[aid] : null;
  if (!meta) return;
  meta.expanded = !meta.expanded;
  patchFokuszeileDom(aid);
};
J.act['chat-jump-end'] = () => {
  const m = $('#msgs');
  if (!m) return;
  chatStickBottom = true;
  m.scrollTo({ top: m.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const btn = $('#chat-jump');
  if (btn) btn.hidden = true;
};
const nameOf = (id, fallbackAgentId) => J.resolveAgent(id, fallbackAgentId).name;
const current = () => J.allAgents.find((x) => x.id === J.S.agent) || J.agents[0] || J.allAgents[0];
// The run each agent's DM has open (chat.send answers with its runId), for Stop (runs.cancel).
J.agentRuns = Object.create(null);
const browserButton = `<button class="btn sm" data-act="open-browser">${ic('browser', 14)}Browser</button>`;
// `eyebrow`, `title` and `file` are on cards older versions have left in the chat; new ones carry `dateLabel` and `source`.
function briefingCardHtml(b, id) {
  const cells = (b.cells || []).map((c) => { const text = `<span class="k">${esc(c.k)}</span><span class="v">${esc(c.v)}</span><span class="d">${esc(c.d)}</span>`; return c.go ? `<button class="tcard-cell" data-go="${esc(c.go)}">${text}</button>` : `<div class="tcard-cell">${text}</div>`; }).join('');
  const when = b.dateLabel ? [b.dateLabel, b.timeLabel, b.catchUp && J.t('nachgeholt', 'caught up')].filter(Boolean).join(' · ') : b.eyebrow || '';
  const said = b.assessment;
  const body = said ? `<p>${esc(said.text)}</p>${said.steps?.length ? `<ol>${said.steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>` : ''}` : esc(b.summary || '');
  return `<div class="tcard brief-card">
    <div class="tcard-h"><span class="tcard-ic">${ic('sparkles', 16)}</span><div class="meta"><small>${esc(when)}</small><b>${esc(b.title || 'Morning Briefing')}</b></div><button class="ib sm" data-act="brief-dismiss" ${id ? `data-m="${esc(id)}"` : ''} aria-label="${J.t('Schließen', 'Close')}" title="${J.t('Schließen', 'Close')}">${ic('x', 14)}</button></div>
    <div class="tcard-sum"><div class="box">${body}</div></div>
    ${cells ? `<div class="tcard-grid">${cells}</div>` : ''}
    <div class="tcard-act"><button class="btn" data-go="ready">${ic('sparkles', 13)}${J.t('Vorbereitet', 'Prepared')}</button><button class="tcard-cta" data-act="brief-speak" data-lang="${esc(b.lang || 'de')}" data-text="${esc(b.speech || b.summary || '')}">${ic('play', 14)}${J.t('Briefing anhören', 'Listen to the briefing')}</button></div>
    ${b.source ? `<div class="tcard-foot"><span>${esc(b.source)}</span></div>` : ''}
  </div>`;
}
function videoInlineHtml(v) {
  return `<div class="vid-inline">
    ${v.src ? `<video controls preload="metadata" src="${esc(v.src)}"></video>` : `<div style="aspect-ratio:16/9;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;text-align:center;background:linear-gradient(145deg,#0d111d,#141022)"><b style="font-size:15px">${esc(v.title || 'Tandem Video')}</b><span class="tiny muted" style="margin-top:6px">${esc(v.caption || 'Video bereit zum Abspielen')}</span></div>`}
    <div class="vid-inline-bar"><span><b>${esc(v.title || 'Video')}</b></span>${v.speech ? `<button class="btn xs" data-act="brief-speak" data-text="${esc(v.speech)}">${ic('play', 11)}Stimme</button>` : ''}</div>
  </div>`;
}
function liveSessionCardHtml(live) {
  const turns = Array.isArray(live.turns) ? live.turns : [];
  const tasks = Array.isArray(live.tasks) ? live.tasks : [];
  const active = live.status === 'active';
  const taskHtml = tasks.length
    ? `<div class="steps" style="margin-top:8px">${tasks.map((t) => `<span class="step">${ic('check', 11, 2.2)}${esc(t)}</span>`).join('')}</div>`
    : '';
  const transcriptHtml = turns.map((turn) => `<div class="small" style="padding:6px 0;border-top:1px solid var(--border)">
    ${turn.user ? `<div><b>Du</b> <span class="tiny muted">${esc(turn.t || '')}</span>: ${esc(turn.user)}</div>` : ''}
    ${turn.assistant ? `<div style="margin-top:2px"><b>Tandem</b>: ${esc(turn.assistant)}</div>` : ''}
  </div>`).join('');
  return `<details class="tcard live-card" ${active ? 'open' : ''}>
    <summary class="tcard-h" style="cursor:pointer;list-style:none">
      <span class="tcard-ic">${ic('mic', 15)}</span>
      <div class="meta"><small>Live-Sitzung · ${turns.length} ${turns.length === 1 ? 'Runde' : 'Runden'} · ${esc(live.startedAt || '')}</small><b>${esc(live.summary || 'Sprachsitzung mit Tandem')}</b></div>
      <span class="pill ${active ? 'a' : 'g'}">${active ? 'Live' : 'Archiviert'}</span>
    </summary>
    <div class="tcard-sum"><div class="box">${taskHtml || '<span class="tiny muted">Keine offenen Aufgaben erkannt.</span>'}<div style="margin-top:8px">${transcriptHtml || '<span class="tiny muted">Noch kein Transkript.</span>'}</div></div></div>
  </details>`;
}
function contextCardHtml(ctx) {
  const tasks = Array.isArray(ctx.openTasks) ? ctx.openTasks : [];
  const facts = Array.isArray(ctx.pinnedFacts) ? ctx.pinnedFacts : [];
  return `<div class="tcard ctx-card">
    <div class="tcard-h"><span class="tcard-ic">${ic('sparkles', 15)}</span><div class="meta"><small>Neuer Chat mit Kontext · ${esc(String(ctx.messageCount ?? 0))} archivierte Einträge</small><b>Kontext übernommen</b></div><span class="pill">Kontext</span></div>
    <div class="tcard-sum"><div class="box">
      <div class="small">${esc(ctx.summary || '')}</div>
      ${tasks.length ? `<div class="steps" style="margin-top:8px">${tasks.map((t) => `<span class="step">${ic('check', 11, 2.2)}${esc(t)}</span>`).join('')}</div>` : ''}
      ${facts.length ? `<div class="tiny muted" style="margin-top:8px">Angeheftet: ${facts.map((f) => esc(f)).join(' · ')}</div>` : ''}
    </div></div>
    <div class="tcard-foot"><span>${ic('archive', 11)} Vollständiger Verlauf archiviert</span><span class="mono">${esc(ctx.archivePath || ctx.archiveId || '')}</span></div>
  </div>`;
}
const MC_SEL = new Map(); // msgId -> Set<threadId>
function getMcSet(msgId, items) {
  if (!MC_SEL.has(msgId)) MC_SEL.set(msgId, new Set(items.filter((x) => x.suggested).map((x) => x.id)));
  return MC_SEL.get(msgId);
}
function mailCleanupCardHtml(mc, msgId) {
  const items = Array.isArray(mc.items) ? mc.items : [];
  if (mc.status === 'done') {
    const r = mc.result || {};
    const total = Number(r.trashed || 0) + Number(r.alreadyTrashed || 0);
    return `<div class="tcard">
      <div class="tcard-h"><span class="tcard-ic" style="color:var(--green,#4ade80)">${ic('check', 15, 2.2)}</span><div class="meta"><small>Erledigt · Gmail &amp; Outlook</small><b>${total} E-Mails in den Papierkorb verschoben</b></div><span class="pill g">Done</span></div>
      <div class="tcard-sum"><div class="box" style="padding:10px 13px;font-size:12.5px;color:var(--sub)">${r.alreadyTrashed ? `${r.alreadyTrashed} bereits gelöschte lokal bereinigt · ` : ''}${(r.failed || []).length ? `${r.failed.length} fehlgeschlagen` : 'Synchronisiert mit Provider &amp; Tandem.'}</div></div>
      <div class="tcard-act"><button class="tcard-cta" data-go="inbox">Zur Inbox</button></div>
    </div>`;
  }
  const sel = getMcSet(msgId, items);
  const gSel = items.filter((x) => sel.has(x.id) && x.src === 'gmail').length;
  const oSel = items.filter((x) => sel.has(x.id) && x.src === 'outlook').length;
  const noiseN = items.filter((x) => x.suggested).length;
  return `<div class="tcard" data-mc-card="${esc(msgId)}">
    <div class="tcard-h"><span class="tcard-ic">${ic('trash', 15)}</span><div class="meta"><small>E-Mail Aufräumen · Gmail &amp; Outlook</small><b>${sel.size} E-Mails zum Löschen ausgewählt</b></div><span class="pill a">${gSel} Gmail · ${oSel} Outlook</span></div>
    <div class="tcard-sum"><div class="box">
      <div class="mc-bar">
        <button class="chip ${sel.size === noiseN && noiseN > 0 ? 'on' : ''}" data-act="mc-preset" data-m="${esc(msgId)}" data-p="noise">Nur Noise (${noiseN})</button>
        <button class="chip" data-act="mc-preset" data-m="${esc(msgId)}" data-p="gmail">Nur Gmail</button>
        <button class="chip" data-act="mc-preset" data-m="${esc(msgId)}" data-p="outlook">Nur Outlook</button>
        <button class="chip" data-act="mc-preset" data-m="${esc(msgId)}" data-p="all">Alle (${items.length})</button>
        <button class="chip" data-act="mc-preset" data-m="${esc(msgId)}" data-p="none">Keine</button>
      </div>
      ${items.length ? items.map((x) => {
        const on = sel.has(x.id);
        const appName = J.APPS[x.src]?.name || x.src;
        return `<div class="mc-row ${on ? 'on' : ''}" data-act="mc-toggle" data-m="${esc(msgId)}" data-t="${esc(x.id)}">
          <span class="ib-cb ${on ? 'on' : ''}">${on ? ic('check', 10, 3) : ''}</span>
          ${J.tile(x.src, 18)}
          <div class="info"><div class="r1"><b>${esc(x.from)}</b><span>${esc(x.subj)}</span></div><div class="r2">${esc(appName)} · ${esc(x.reason || '')}</div></div>
          ${x.suggested ? '<span class="pill">Noise</span>' : '<span class="pill a">Behalten</span>'}
        </div>`;
      }).join('') : '<div style="padding:14px;text-align:center" class="tiny muted">Keine Gmail/Outlook-Mails vorhanden.</div>'}
    </div></div>
    <div class="tcard-act">
      <button class="btn sm ghost" data-act="mc-preset" data-m="${esc(msgId)}" data-p="none">Leeren</button>
      <button class="tcard-cta red" data-act="mc-exec" data-m="${esc(msgId)}" ${sel.size ? '' : 'disabled'}>${ic('trash', 13)}${sel.size} in Papierkorb verschieben</button>
    </div>
    <div class="tcard-foot"><span>${ic('shield', 11)} Nur Papierkorb / Gelöschte Elemente · wiederherstellbar</span><span class="mono">mail.cleanup_propose → trash_mail_batch</span></div>
  </div>`;
}
J.act['mc-toggle'] = (el) => {
  const m = read('message').find((x) => x.id === el.dataset.m);
  if (m?.card?.kind !== 'mail_cleanup') return;
  const sel = getMcSet(m.id, m.card.items || []);
  const tid = el.dataset.t;
  if (sel.has(tid)) sel.delete(tid); else sel.add(tid);
  J.renderStage(true);
};
J.act['mc-preset'] = (el) => {
  const m = read('message').find((x) => x.id === el.dataset.m);
  if (m?.card?.kind !== 'mail_cleanup') return;
  const items = m.card.items || [];
  const p = el.dataset.p;
  if (p === 'noise') MC_SEL.set(m.id, new Set(items.filter((x) => x.suggested).map((x) => x.id)));
  else if (p === 'gmail') MC_SEL.set(m.id, new Set(items.filter((x) => x.src === 'gmail' && x.suggested).map((x) => x.id)));
  else if (p === 'outlook') MC_SEL.set(m.id, new Set(items.filter((x) => x.src === 'outlook' && x.suggested).map((x) => x.id)));
  else if (p === 'all') MC_SEL.set(m.id, new Set(items.map((x) => x.id)));
  else MC_SEL.set(m.id, new Set());
  J.renderStage(true);
};
J.act['mc-exec'] = async (el) => {
  const m = read('message').find((x) => x.id === el.dataset.m);
  if (m?.card?.kind !== 'mail_cleanup') return;
  const ids = [...getMcSet(m.id, m.card.items || [])];
  if (!ids.length) return;
  el.disabled = true;
  try {
    const res = await request('connectors.trash_mail_batch', { ids, confirmed: true });
    await apply({ entity: 'message', op: 'update', id: m.id, data: { card: { ...m.card, status: 'done', result: res } } });
    MC_SEL.delete(m.id);
    await refresh('thread', 'card', 'message');
    J.renderStage(true);
    const okCount = Number(res?.trashed || 0) + Number(res?.alreadyTrashed || 0);
    const failCount = (res?.failed || []).length;
    J.toast({ kind: failCount ? 'warn' : 'ok', title: `${okCount} von ${ids.length} aufgeräumt`, body: res?.alreadyTrashed ? `${res.alreadyTrashed} bereits gelöscht (lokal bereinigt)` : 'Gmail/Outlook aktualisiert.' });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Aufräumen fehlgeschlagen', body: e?.message || String(e) });
    el.disabled = false;
  }
};
const DOC_MODAL_STATE = { doc: null, printA4: false, sheetIdx: 0 };
function docPagesHtml(preview, { printA4 = false, compact = false } = {}) {
  const kind = preview?.kind || 'pdf';
  if (kind === 'pptx') {
    const slides = Array.isArray(preview.slides) ? preview.slides : [];
    if (!slides.length) return '<div class="tiny muted">Keine Folien gefunden.</div>';
    return `<div class="slide-stack">${slides.map((s) => `<div class="slide-card">
      <div class="slide-stage" ${compact ? 'style="padding:16px 20px"' : ''}>
        ${s.eyebrow ? `<div class="slide-eyebrow">${esc(s.eyebrow)}</div>` : ''}
        <div class="slide-title" ${compact ? 'style="font-size:16px"' : ''}>${esc(s.title || `Folie ${s.index}`)}</div>
        ${(s.bullets || []).length ? `<ul class="slide-bullets">${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        <span class="slide-num">${esc(String(s.index))} / ${esc(String(slides.length))}</span>
      </div>
      ${s.notes ? `<div class="slide-notes"><b>Notizen</b>${esc(s.notes)}</div>` : ''}
    </div>`).join('')}</div>`;
  }
  if (kind === 'xlsx') {
    const sheets = Array.isArray(preview.sheets) ? preview.sheets : [];
    const activeIdx = Math.min(DOC_MODAL_STATE.sheetIdx, Math.max(0, sheets.length - 1));
    const sheet = sheets[activeIdx] || { name: 'Tabelle', rows: [], formulas: {} };
    const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
    const fxEntries = Object.entries(sheet.formulas || {});
    const fxText = fxEntries.length ? `${fxEntries[0][0]}: ${fxEntries[0][1]}` : `${rows.length} Zeilen · ${sheet.name}`;
    return `<div class="xlsx-wrap">
      ${sheets.length > 1 ? `<div class="xlsx-tabs">${sheets.map((sh, idx) => `<button class="chip ${idx === activeIdx ? 'on' : ''}" data-sv-sheet="${idx}">${esc(sh.name)}</button>`).join('')}</div>` : ''}
      <div class="fx-bar"><b>fx</b><span>${esc(fxText)}</span></div>
      <div class="xlsx-scroll"><table class="xlsx-tbl">${rows.slice(0, compact ? 10 : 80).map((r, ri) => `<tr>${r.map((cell) => ri === 0 ? `<th>${esc(cell)}</th>` : `<td class="${/^-?[\d.,€%\s]+$/.test(cell) ? 'num' : ''}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</table></div>
    </div>`;
  }
  const pages = Array.isArray(preview?.pages) ? preview.pages : [{ page: 1, heading: preview?.name || 'Dokument', text: preview?.text || '' }];
  return `<div class="page-stack">${pages.map((pg) => `<div class="dark-doc-sheet ${printA4 ? 'print-a4' : ''}" ${compact ? 'style="padding:14px 16px"' : ''}>
    <div class="sheet-eyebrow"><span>${esc(preview?.projectName || 'Tandem')} · ${esc((kind || 'DOC').toUpperCase())}</span><span>Seite ${pg.page} / ${pages.length}</span></div>
    ${Array.isArray(pg.blocks) && pg.blocks.length
      ? pg.blocks.map((b) => b.type === 'heading' ? `<div class="sheet-blk-h">${esc(b.text)}</div>` : `<p class="sheet-blk-p">${esc(b.text)}</p>`).join('')
      : `<div class="sheet-body">${esc(pg.text || '')}</div>`}
    <div class="sheet-foot"><span>${esc(preview?.name || '')}</span><span>Seite ${pg.page} von ${pages.length}</span></div>
  </div>`).join('')}</div>`;
}
function documentCardHtml(doc, msgId) {
  const kind = (doc.docKind || doc.preview?.kind || 'pdf').toLowerCase();
  const badge = kind.toUpperCase();
  const metaParts = [doc.projectName || doc.project, doc.path, doc.sizeLabel].filter(Boolean);
  const preview = doc.preview || { kind, name: doc.name, projectName: doc.projectName, pages: [{ page: 1, text: doc.summary || '' }] };
  return `<div class="doccard" data-doc-card="${esc(msgId)}">
    <div class="doccard-h">
      <span class="doc-badge ${esc(kind)}">${esc(badge)}</span>
      <div class="doccard-meta"><b>${esc(doc.title || doc.name || 'Dokument')}</b><small>${esc(metaParts.join(' · '))}</small></div>
      <span class="pill g">Gespeichert</span>
    </div>
    <div class="inline-scroll-doc">${docPagesHtml(preview, { printA4: false, compact: true })}</div>
    <div class="doccard-act">
      <button class="btn sm p" data-act="doc-stage" data-m="${esc(msgId)}">${ic('eye', 13)}Vorschau</button>
      ${doc.project && doc.path ? `<button class="btn sm" data-go="projects" data-p="${esc(doc.project)}" data-file="${esc(doc.path)}">${ic('folder', 13)}Im Projekt</button>` : ''}
      ${doc.project && doc.path ? `<button class="btn sm" data-act="doc-open-mac" data-p="${esc(doc.project)}" data-file="${esc(doc.path)}">Auf Mac öffnen ↗</button>` : ''}
      <span class="sp"></span>
      <button class="btn sm ghost" data-act="doc-revise" data-name="${esc(doc.name || doc.title || 'Dokument')}">Überarbeiten</button>
    </div>
  </div>`;
}
async function openDocStageViewer(doc) {
  DOC_MODAL_STATE.doc = doc;
  DOC_MODAL_STATE.printA4 = false;
  DOC_MODAL_STATE.sheetIdx = 0;
  let preview = doc.preview;
  if ((!preview || (!preview.pages && !preview.slides && !preview.sheets)) && doc.project && doc.path) {
    try { preview = await request('files.preview', { project: doc.project, path: doc.path }); } catch {}
  }
  const kind = (doc.docKind || preview?.kind || 'pdf').toLowerCase();
  const dlg = document.createElement('dialog');
  dlg.className = 'sv-modal';
  const renderModal = () => {
    const canTogglePrint = kind === 'pdf' || kind === 'docx';
    dlg.innerHTML = `<div class="sv-h">
      <span class="doc-badge ${esc(kind)}">${esc(kind.toUpperCase())}</span>
      <div class="doccard-meta"><b>${esc(doc.title || doc.name || 'Dokument')}</b><small>${esc([doc.projectName || doc.project, doc.path, doc.sizeLabel].filter(Boolean).join(' · '))}</small></div>
      ${canTogglePrint ? `<div class="seg sm"><button data-sv-theme="dark" class="${!DOC_MODAL_STATE.printA4 ? 'on' : ''}">Tandem Dark</button><button data-sv-theme="a4" class="${DOC_MODAL_STATE.printA4 ? 'on' : ''}">Druck-A4</button></div>` : ''}
      ${doc.project && doc.path ? `<button class="btn sm" data-sv-mac="1">Auf Mac öffnen ↗</button>` : ''}
      <form method="dialog"><button class="btn sm">Schließen</button></form>
    </div>
    <div class="sv-b">${docPagesHtml(preview, { printA4: DOC_MODAL_STATE.printA4, compact: false })}</div>`;
    dlg.querySelectorAll('[data-sv-theme]').forEach((btn) => btn.addEventListener('click', () => {
      DOC_MODAL_STATE.printA4 = btn.dataset.svTheme === 'a4';
      renderModal();
    }));
    dlg.querySelectorAll('[data-sv-sheet]').forEach((btn) => btn.addEventListener('click', () => {
      DOC_MODAL_STATE.sheetIdx = Number(btn.dataset.svSheet) || 0;
      renderModal();
    }));
    const macBtn = dlg.querySelector('[data-sv-mac]');
    if (macBtn) macBtn.addEventListener('click', () => {
      request('files.open', { project: doc.project, path: doc.path }).catch((e) => J.toast({ kind: 'warn', title: 'Konnte Datei nicht öffnen', body: e?.message || String(e) }));
    });
  };
  renderModal();
  dlg.addEventListener('close', () => dlg.remove(), { once: true });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(dlg);
  dlg.showModal();
}
J.act['doc-stage'] = (el) => {
  const m = read('message').find((x) => x.id === el.dataset.m);
  if (m?.card?.kind === 'document') openDocStageViewer(m.card);
};
J.act['doc-open-mac'] = async (el) => {
  try {
    await request('files.open', { project: el.dataset.p, path: el.dataset.file });
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Öffnen fehlgeschlagen', body: e?.message || String(e) });
  }
};
J.act['doc-revise'] = (el) => {
  const inp = $('#ask-in');
  if (inp) {
    inp.value = `Bitte überarbeite ${el.dataset.name}: `;
    inp.focus();
  }
};
// A briefing being made has its own thinking line, under this key in CHAT_RUN_META: no agent works on it.
const BRIEFING = '/briefing';
async function briefingEnded({ status, message } = {}) {
  if (!CHAT_RUN_META[BRIEFING]) return;
  clearChatMeta(BRIEFING);
  if (status === 'failed') J.toast({ kind: 'warn', title: J.t('Das Briefing hat nicht geklappt', 'The briefing did not work'), body: message || J.t('Bitte versuch es noch einmal.', 'Please try again.') });
  await refresh('message'); if (J.S.page === 'chat') J.renderStage(true);
}
on('briefing', briefingEnded);
on('reconnect', async () => { // the event may have been missed; without a run the brain was restarted and it is lost
  if (!CHAT_RUN_META[BRIEFING]) return;
  const run = await request('briefing.get', {}).then((r) => r.run || { status: 'failed' }, () => null); // no answer: the next reconnect asks again
  if (run && run.status !== 'running') briefingEnded(run);
});
function msgHtml(m) {
  if (m.day) return `<div class="daysep">${esc(m.day)}</div>`;
  const a = J.resolveAgent(m.who, m.agent || 'main');
  const isMe = m.who === 'me';
  const txt = isMe
    ? esc(m.text).replace(/(?<![\w.])@([A-ZÄÖÜa-zäöü][\wäöü-]*(?: Coach)?)/g, '<span class="at">@$1</span>')
    : renderMarkdownHtml(m.text);
  let card = '';
  if (m.card) {
    if (m.card.kind === 'briefing') {
      card = briefingCardHtml(m.card, m.id);
    } else if (m.card.kind === 'live_session') {
      card = liveSessionCardHtml(m.card);
    } else if (m.card.kind === 'context_handoff') {
      card = contextCardHtml(m.card);
    } else if (m.card.kind === 'mail_cleanup') {
      card = mailCleanupCardHtml(m.card, m.id);
    } else if (m.card.kind === 'document') {
      card = documentCardHtml(m.card, m.id);
    } else if (m.card.kind === 'agent_lanes') {
      card = agentLanesCardHtml(m.card, m.id);
    } else if (m.card.kind === 'approval') {
      const liveCard = m.card.cardId ? (J.cards || read('card')).find((c) => c.id === m.card.cardId) : m.card;
      if (liveCard && J.renderApprovalCard) card = `<div class="chat-acard-wrap">${J.renderApprovalCard(liveCard)}</div>`;
    } else {
      const l = J.lanes.find((x) => x.id === m.card.lane) || { status: 'running', pct: 30 };
      const ag = J.resolveAgent(m.card.agent, m.agent || 'main');
      const isDone = l.status === 'done';
      const isFail = l.status === 'failed' || l.status === 'blocked';
      card = `<div class="subcard xpl ${isDone ? 'is-done' : ''}">
        ${J.avatar(ag, 28)}
        <div class="grow">
          <b>${esc(ag.name)}</b>
          <small>${esc(isDone && l.done ? l.done : (l.note || m.card.title || ''))}</small>
        </div>
        <span class="ix">
          ${isDone ? `<span class="end">${ic('check', 16, 2.4)}</span>` : isFail ? `<span class="bad">${ic('x', 15, 2.4)}</span>` : '<span class="dots"><i></i><i></i><i></i></span>'}
          <span class="pill ${isDone ? 'g' : isFail ? 'r' : 'a'}">${isDone ? J.t('Fertig', 'Done') : isFail ? J.t('Fehler', 'Failed') : J.t('Läuft', 'Running')}</span>
          ${isDone && m.card.go ? `<button class="btn xs" data-go="${m.card.go}" ${m.card.thread ? `data-thread="${m.card.thread}"` : ''}>${J.t('Öffnen', 'Open')} ${ic('arrow', 10)}</button>` : ''}
        </span>
      </div>`;
    }
  }
  const extra = (m.briefing ? briefingCardHtml(m.briefing) : '')
    + (m.video ? videoInlineHtml(m.video) : '')
    + (m.liveSession ? liveSessionCardHtml(m.liveSession) : '')
    + (m.contextCard ? contextCardHtml(m.contextCard) : '');
  const stepsHtml = Array.isArray(m.steps) && m.steps.length ? renderFoldedStepsHtml(m.steps, m.stepSeconds || 0) : '';
  return `<div class="msg ${isMe ? 'me' : ''}"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(a.name)}</b><span>${m.t}</span></div>${stepsHtml}${m.text ? `<div class="m-text${isMe ? '' : ' md'}">${txt}</div>` : ''}${card}${extra}</div></div>`;
}
J.msgHtml = msgHtml;
function handoff(text, source) {
  for (const agent of J.agents.filter((item) => item.id !== source).sort((a, b) => b.name.length - a.name.length)) {
    const needle = '@' + agent.name;
    const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase());
    if (index < 0 || (index > 0 && !/\s/.test(text[index - 1]))) continue;
    const end = index + needle.length;
    if (end < text.length && !/[\s,.:;!?]/.test(text[end])) continue;
    const task = (text.slice(0, index) + text.slice(end)).trim();
    if (task) return { target: agent.id, task };
  }
  return null;
}
const SLASH_COMMANDS = [
  { cmd: '/new', desc: 'Verlauf archivieren und neuen Chat mit Kontext starten' },
  { cmd: '/model ', desc: 'Modell dieses Agents wechseln (z.B. /model gpt-6.3-astra)' },
  { cmd: '/skill ', desc: 'Skills anzeigen oder direkt als /<name> starten (z.B. /grill-me)' },
  { cmd: '/briefing', desc: 'Morning Briefing neu zusammenstellen' },
  { cmd: '/cleanup', desc: 'E-Mail-Aufräumkarte (Gmail & Outlook) öffnen' },
  { cmd: '/browser ', desc: 'Webseite im integrierten Browser öffnen (z.B. /browser https://…)' },
  { cmd: '/clear', desc: 'Chat-Verlauf dieses Agents leeren' },
  { cmd: '/dream', desc: 'Memory jetzt konsolidieren' },
  { cmd: '/status', desc: 'Aktives Modell, Voice-Modus, Apps & Ziele anzeigen' },
  { cmd: '/screen ', desc: 'Screen-Agent starten (z.B. /screen Öffne Safari)' },
  { cmd: '/automations', desc: 'Automations & Zeitpläne öffnen' },
  { cmd: '/help', desc: 'Alle verfügbaren Befehle anzeigen' },
];
J.slashCommands = SLASH_COMMANDS;
const SLASH_MODEL_CACHE = {};
const SLASH_SKILL_CACHE = {};
J.loadSlashModels = async (agentId) => {
  const ag = J.agents.find((x) => x.id === agentId) || J.agents[0];
  const harness = ag?.harness || 'deepagents';
  if (SLASH_MODEL_CACHE[harness]) return SLASH_MODEL_CACHE[harness];
  try {
    const rows = ag?.harness
      ? await request('harness.models', { harness })
      : (await request('models.list')).map((id) => ({ id, name: id }));
    SLASH_MODEL_CACHE[harness] = Array.isArray(rows) ? rows : [];
  } catch {
    try {
      const list = await request('models.list');
      SLASH_MODEL_CACHE[harness] = (Array.isArray(list) ? list : []).map((id) => ({ id, name: id }));
    } catch {
      SLASH_MODEL_CACHE[harness] = [];
    }
  }
  return SLASH_MODEL_CACHE[harness];
};
J.loadSlashSkills = async (agentId) => {
  const ag = J.agents.find((x) => x.id === agentId) || J.agents[0];
  const key = `${agentId || 'main'}:${ag?.project || ''}:${ag?.folder || ''}`;
  if (SLASH_SKILL_CACHE[key]) return SLASH_SKILL_CACHE[key];
  try {
    const res = await request('skills.list', { agent: agentId, project: ag?.project || undefined, folder: ag?.folder || undefined });
    SLASH_SKILL_CACHE[key] = Array.isArray(res?.skills) ? res.skills : [];
  } catch {
    SLASH_SKILL_CACHE[key] = [];
  }
  return SLASH_SKILL_CACHE[key];
};
// Skill names may contain spaces ("Outlook · Inbox triage"): the longest name the text starts with wins, the rest is the task.
function findSkill(skills, text) {
  const t = text.trim(), low = t.toLowerCase();
  const hit = skills.filter((s) => { const n = s.name.toLowerCase(); return low === n || (low.startsWith(n) && /\s/.test(low[n.length])); })
    .sort((a, b) => b.name.length - a.name.length)[0];
  return hit ? { hit, task: t.slice(hit.name.length).trim() } : null;
}
const skillPrompt = ({ hit, task }) => `Use the skill "${hit.name}" (read ${hit.path} first and follow its steps)${task ? `: ${task}` : '.'}`;
function greetingText() {
  const h = new Date().getHours();
  const sal = h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend';
  const name = (J.profile?.name || '').trim();
  return name ? `${sal}, ${name}` : sal;
}
function localNote(agentId, text) {
  const now = new Date().toTimeString().slice(0, 5);
  const tid = THREAD_STATE.active[agentId];
  return apply({
    entity: 'message', op: 'insert',
    data: { id: 'msg_' + J.uid(), agent: agentId, who: agentId, t: now, text, ...(tid ? { thread_id: tid } : {}) },
  });
}
async function runSlashCommand(id, raw) {
  const trimmed = raw.trim();
  const [cmd, ...rest] = trimmed.split(/\s+/);
  const arg = rest.join(' ').trim();
  if (cmd === '/agents') {
    await J.act['chat-live-agents']();
    return true;
  }
  if (cmd === '/briefing') {
    if (id !== 'main') J.go('chat', { agent: 'main' }); // it always lands in Tandem's own chat
    ensureChatMeta(BRIEFING, J.t('Stellt dein Briefing zusammen', 'Putting your briefing together'));
    chatStickBottom = true; J.renderStage(true);
    request('briefing.generate', {}).catch((e) => briefingEnded({ status: 'failed', message: e?.message })); // the end comes as an event
    return true;
  }
  if (cmd === '/cleanup') {
    const src = /outlook/i.test(arg) ? 'outlook' : /gmail/i.test(arg) ? 'gmail' : 'all';
    await request('mail.cleanup_propose', { agent: id, src, postToChat: true });
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/browser') {
    openBrowserSheet(arg);
    return true;
  }
  if (cmd === '/new') {
    const pinnedFacts = arg ? [arg] : [];
    const res = await request('chat.new_with_context', { agent: id, pinnedFacts });
    await refresh('message');
    J.renderStage(true);
    J.toast({ kind: 'ok', title: 'Neuer Chat mit Kontext', body: `${res?.archived ?? 0} Einträge archiviert.` });
    return true;
  }
  if (cmd === '/clear') {
    await request('chat.clear', { agent: id });
    await refresh('message');
    J.renderStage(true);
    J.toast({ kind: 'ok', title: 'Chat geleert' });
    return true;
  }
  if (cmd === '/dream') {
    J.typing = id; J.thinkLbl = 'dreaming · consolidating memory'; J.renderStage(true);
    try {
      const res = await request('memory.dream', {});
      await localNote(id, `Dreaming abgeschlossen: ${res?.summary || res?.status || 'Memory/buffer.md konsolidiert.'}`);
    } catch (e) {
      await localNote(id, `Dreaming Hinweis: ${e?.message || String(e)}`);
    } finally {
      J.typing = null; await refresh('message'); J.renderStage(true);
    }
    return true;
  }
  if (cmd === '/status') {
    const ag = J.agents.find((x) => x.id === id) || J.agents[0];
    const apps = Object.keys(J.conn || {}).length;
    const autos = read('automation').filter((a) => a.on).length;
    await localNote(id, `Status · ${J.profile?.workspaceTitle || 'Tandem'}\n• Agent: ${ag?.name || 'Tandem'} (${ag?.model || 'default'})\n• Verbundene Apps: ${apps}\n• Aktive Automations: ${autos}\n• Voice Hotkey: ${$('#ask-talk-kbd')?.textContent || '⌥⌘ talk'}`);
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/automations') { J.go('automations'); return true; }
  if (cmd === '/help') {
    await localNote(id, `Verfügbare Befehle:\n${SLASH_COMMANDS.map((c) => `• ${c.cmd.trim()} — ${c.desc}`).join('\n')}`);
    await refresh('message'); J.renderStage(true);
    return true;
  }
  if (cmd === '/model') {
    const ag = J.agents.find((x) => x.id === id) || J.agents[0];
    const models = await J.loadSlashModels(id);
    if (!arg) {
      const cur = ag?.model || 'Harness default';
      const lines = models.map((m) => `• ${m.id}${m.name && m.name !== m.id ? ` (${m.name})` : ''}`);
      await localNote(id, `Aktuelles Modell für ${ag?.name || id}: ${cur}\n\nVerfügbare Modelle:\n${lines.length ? lines.join('\n') : '• (keine gefunden)'}\n\nWechseln mit: /model <id> (oder /model default)`);
      await refresh('message'); J.renderStage(true);
      return true;
    }
    const target = arg.trim();
    const res = await request('agents.set_model', { id, model: target === 'default' ? '' : target });
    const nextLabel = res?.model || 'Harness default';
    await refresh('agent');
    await localNote(id, `Modell gewechselt: ${ag?.name || id} nutzt jetzt ${nextLabel}.`);
    await refresh('message'); J.render();
    J.toast({ kind: 'ok', title: 'Modell gewechselt', body: nextLabel });
    return true;
  }
  if (cmd === '/skill') {
    const skills = await J.loadSlashSkills(id);
    if (!arg) {
      const lines = skills.map((s) => `• /skill ${s.name} [${s.scope === 'folder' ? 'Ordner' : 'Workspace'}] — ${s.description}`);
      await localNote(id, lines.length ? `Verfügbare Skills:\n${lines.join('\n')}` : 'Keine Skills in diesem Ordner oder Workspace gefunden.');
      await refresh('message'); J.renderStage(true);
      return true;
    }
    if (!findSkill(skills, arg)) {
      J.toast({ kind: 'warn', title: 'Skill nicht gefunden', body: `${arg} — tippe /skill für die Liste.` });
      return true;
    }
    return false; // handled in chatSend to expand into prompt
  }
  if (cmd === '/screen') {
    if (!arg) { J.toast({ kind: 'warn', title: 'Screen-Aufgabe fehlt', body: 'Beispiel: /screen Suche in Safari nach...' }); return true; }
    return false; // pass through to chat.send with Screen-Agent instruction
  }
  return false;
}
// Persistent Multi-Thread state per agent (Phase 7 M30 · T30.1)
const THREAD_STATE = { byAgent: {}, active: {}, loading: new Set() };
function loadAgentThreads(agentId, force = false) {
  if (!agentId || THREAD_STATE.loading.has(agentId) || (!force && THREAD_STATE.byAgent[agentId])) return;
  THREAD_STATE.loading.add(agentId);
  request('chat.threads_list', { agent: agentId }).then((res) => {
    THREAD_STATE.byAgent[agentId] = Array.isArray(res?.threads) ? res.threads : [];
    if (res?.activeThreadId) THREAD_STATE.active[agentId] = res.activeThreadId;
  }).catch(() => {
    THREAD_STATE.byAgent[agentId] = [];
  }).finally(() => {
    THREAD_STATE.loading.delete(agentId);
    if (J.S.page === 'chat' && J.S.agent === agentId) J.render();
  });
}
on('chat.thread', (ev) => {
  const aid = ev?.agent || ev?.thread?.agent;
  if (!aid) return;
  if (ev?.threadId && ev.action === 'switched') THREAD_STATE.active[aid] = ev.threadId;
  if (ev?.activeThreadId) THREAD_STATE.active[aid] = ev.activeThreadId;
  loadAgentThreads(aid, true);
  refresh('message').then(() => { if (J.S.page === 'chat' && J.S.agent === aid) J.render(); });
});

// The agent's answer arrives as a `changed` event; until then the thread shows the thinking line.
J.chatSend = async (text) => {
  const id = J.S.agent;
  if (!id) return;
  if (text.trim().startsWith('/')) {
    let handled = false;
    try {
      handled = await runSlashCommand(id, text);
    } catch (error) {
      J.typing = null;
      J.toast({ kind: 'warn', title: 'Befehl fehlgeschlagen', body: error?.message || String(error) });
      J.renderStage(true);
      return;
    }
    if (handled) return;
    if (text.trim().startsWith('/screen ')) {
      text = `Use the screen agent tools (screen.find / screen.act / screen.task, starting in background or dry_run mode as appropriate) to complete this on my Mac: ${text.trim().slice(8)}`;
    } else if (text.trim().startsWith('/skill ')) {
      const found = findSkill(await J.loadSlashSkills(id), text.trim().slice(7));
      if (found) text = skillPrompt(found);
    } else {
      const trimmed = text.trim();
      const builtin = new Set(SLASH_COMMANDS.map((c) => c.cmd.trim().toLowerCase()));
      if (trimmed.length > 1 && !builtin.has(trimmed.split(/\s+/)[0].toLowerCase())) {
        const found = findSkill(await J.loadSlashSkills(id), trimmed.slice(1));
        if (found) text = skillPrompt(found);
      }
    }
  }
  if (/^(?:bitte\s+)?(?:meine\s+)?(?:e-?mails?|mails?|posteingang|inbox)\s+(?:aufräumen|bereinigen|ausmisten)\b/i.test(text.trim())) {
    const now = new Date().toTimeString().slice(0, 5);
    const src = /outlook/i.test(text) && !/gmail/i.test(text) ? 'outlook' : /gmail/i.test(text) && !/outlook/i.test(text) ? 'gmail' : 'all';
    await apply({ entity: 'message', op: 'insert', data: { id: 'msg_' + J.uid(), agent: id, who: 'me', t: now, text } });
    try {
      await request('mail.cleanup_propose', { agent: id, src, postToChat: true });
      await refresh('message');
      J.renderStage(true);
    } catch (e) {
      J.toast({ kind: 'warn', title: 'Aufräumkarte fehlgeschlagen', body: e?.message || String(e) });
    }
    return;
  }
  const mentioned = handoff(text, id);
  J.typing = id;
  chatStickBottom = true;
  const startLbl = mentioned ? J.t('Übergibt an Agent …', 'Handing off …') : J.t('Denkt nach …', 'Thinking …');
  J.thinkLbl = startLbl;
  clearChatMeta(id);
  ensureChatMeta(id, startLbl);
  J.renderStage(true);
  try {
    const activeThreadId = THREAD_STATE.active[id];
    const result = mentioned
      ? await request('chat.mention', { agent: id, target: mentioned.target, text: mentioned.task })
      : await request('chat.send', { agent: id, text, ...(activeThreadId ? { threadId: activeThreadId } : {}) });
    if (result?.runId) { J.chatRunThreads[result.runId] = id; J.agentRuns[id] = result.runId; }
    if (result?.threadId) THREAD_STATE.active[id] = result.threadId;
    await refresh('message', 'run');
    loadAgentThreads(id, true);
    J.renderStage(true);
  } catch (error) {
    J.typing = null;
    clearChatMeta(id);
    J.toast({ kind: 'warn', title: 'Chat could not start', body: error?.message || String(error) });
    J.renderStage(true);
  }
};
function handleRunEvent(event) {
  const thread = event.thread || J.chatRunThreads[event.runId];
  if (!thread) return;
  J.chatRunThreads[event.runId] = thread;
  if (event.kind === 'step') {
    const data = event.data || {};
    const tool = String(data.tool || data.name || data.step || '').replace(/^mcp__[^_]+__/, '').trim();
    const lbl = formatStepLabel(data);
    const res = String(data.result || data.summary || data.detail || '').trim();
    const status = String(data.status || '').toLowerCase();
    const fail = status === 'failed' || status === 'fail' || status === 'error';
    const isDone = status === 'done' || fail || !!res;
    J.thinkLbl = lbl;
    const meta = ensureChatMeta(thread, lbl);
    if (isDone) {
      let matched = null;
      for (let i = meta.steps.length - 1; i >= 0; i--) {
        const s = meta.steps[i];
        if (s.status === 'run' && ((tool && s.tool === tool) || s.label === lbl || !tool)) {
          matched = s;
          break;
        }
      }
      if (matched) {
        matched.status = fail ? 'fail' : 'done';
        if (res) matched.result = res;
        meta.currentLabel = matched.label;
      } else {
        meta.steps.push({ tool, label: lbl, result: res, status: fail ? 'fail' : 'done' });
      }
      meta.echo = res || '';
      meta.echoFail = fail;
    } else {
      for (const s of meta.steps) {
        if (s.status === 'run') s.status = 'done';
      }
      meta.steps.push({ tool, label: lbl, result: '', status: 'run' });
      meta.echo = '';
      meta.echoFail = false;
    }
    const stream = J.chatStreams[event.runId];
    if (stream) {
      stream.steps = meta.steps.map((s) => ({ ...s }));
      stream.stepSeconds = Math.max(1, Math.round((Date.now() - meta.startedAt) / 1000));
    }
    if (J.S.page === 'chat' && J.S.agent === thread) {
      if (!patchFokuszeileDom(thread)) J.renderStage(true);
    }
  }
  if (event.kind === 'ask') {
    const meta = ensureChatMeta(thread, J.t('Wartet auf deine Freigabe', 'Waiting for your approval'));
    meta.askCardId = event.data?.cardId || event.data?.card?.id || null;
    refresh('card').then(() => { if (J.S.page === 'chat' && J.S.agent === thread) J.renderStage(true); });
  }
  if (event.kind === 'progress' && typeof event.data?.text === 'string') {
    const meta = CHAT_RUN_META[thread];
    const liveSteps = meta ? meta.steps.map((s) => ({ ...s })) : [];
    const stepSeconds = meta ? Math.max(1, Math.round((Date.now() - meta.startedAt) / 1000)) : 0;
    const prevStream = J.chatStreams[event.runId];
    J.chatStreams[event.runId] = {
      thread,
      text: event.data.text,
      steps: liveSteps.length ? liveSteps : (prevStream?.steps || []),
      stepSeconds: stepSeconds || prevStream?.stepSeconds || 0,
    };
    if (J.S.page === 'chat' && J.S.agent === thread) {
      const liveNode = document.querySelector(`#msgs .msg.live[data-run="${CSS.escape(event.runId)}"] .m-text`);
      if (liveNode) {
        liveNode.innerHTML = renderMarkdownHtml(event.data.text, { streaming: true });
        if (meta) patchFokuszeileDom(thread);
        const m = $('#msgs');
        if (m && chatStickBottom) m.scrollTop = m.scrollHeight;
      } else {
        J.renderStage(true);
      }
    }
  }
  if (event.kind === 'result') {
    delete J.chatStreams[event.runId];
    if (J.agentRuns[thread] === event.runId) delete J.agentRuns[thread];
    if (J.typing === thread) J.typing = null;
    clearChatMeta(thread);
    refresh('message', 'run', 'card').then(() => { if (J.S.page === 'chat' && J.S.agent === thread) J.renderStage(true); });
  }
}
on('run', handleRunEvent);
J._handleRunEvent = handleRunEvent;
watch((entity) => { if (entity === 'message' && !Object.keys(J.chatStreams).length) J.renderStage(true); });
J.page('chat', {
  title: () => esc(nameOf(J.S.agent)), icon: 'chat', flush: true,
  sub: () => { const a = J.allAgents.find((x) => x.id === J.S.agent); return a ? esc(a.role) : ''; },
  onGo: (o) => { if (o.agent) J.S.agent = o.agent; const a = J.agents.find((x) => x.id === J.S.agent); if (a) loadAgentThreads(a.id); if (a?.unread) apply({ entity: 'agent', op: 'update', id: a.id, data: { unread: 0 } }).then(J.refresh); },
  header: chatHeader,
  render() {
    if (!J.agents.length) return '<div class="empty">No active workspace agents. Add an AGENT.md file under Agents/ to make one available.</div>';
    const a = current();
    loadAgentThreads(a.id);
    const allMsgs = J.threads[a.id] || [];
    const agentThreads = THREAD_STATE.byAgent[a.id] || [];
    const activeTid = THREAD_STATE.active[a.id];
    const defaultTid = agentThreads.length ? agentThreads[agentThreads.length - 1].id : activeTid;
    const th = (activeTid && agentThreads.length > 1)
      ? allMsgs.filter((m) => m.thread_id === activeTid || (!m.thread_id && activeTid === defaultTid))
      : allMsgs;
    const liveStreams = Object.entries(J.chatStreams).filter(([, stream]) => stream.thread === a.id);
    const meta = CHAT_RUN_META[a.id];
    const isRunning = !!meta || J.typing === a.id;
    const activeParallel = a.id === 'main' ? J.lanes.filter((l) => ['running', 'waiting'].includes(l.status)) : [];
    const askCard = meta?.askCardId ? (J.cards || read('card')).find((c) => c.id === meta.askCardId && c.status === 'open') : null;
    const liveHtml = liveStreams.map(([runId, stream], idx) => `<div class="msg live" data-run="${esc(runId)}">
      <div class="m-av">${J.avatar(a, 34)}</div>
      <div class="m-body">
        <div class="m-meta"><b>${esc(nameOf(a.id))}</b><span>${isRunning ? J.t('arbeitet', 'working') : J.t('jetzt', 'now')}</span></div>
        ${idx === liveStreams.length - 1 && meta
          ? (activeParallel.length >= 2 ? renderParallelLanesHtml(activeParallel) : renderFokuszeileHtml(a.id, meta))
          : (stream.steps?.length ? renderFoldedStepsHtml(stream.steps, stream.stepSeconds || 0) : '')}
        <div class="m-text md">${renderMarkdownHtml(stream.text, { streaming: true })}</div>
        ${idx === liveStreams.length - 1 && askCard && J.renderApprovalCard ? `<div class="chat-acard-wrap">${J.renderApprovalCard(askCard)}</div>` : ''}
      </div>
    </div>`).join('');
    const briefing = a.id === 'main' && !isRunning && CHAT_RUN_META[BRIEFING];
    const thinkingHtml = briefing ? `<div class="msg thinking"><div class="m-av">${J.avatar(a, 34)}</div><div class="m-body"><div class="m-meta"><b>${esc(a.name)}</b><span>${J.t('arbeitet', 'working')}</span></div>${renderFokuszeileHtml(BRIEFING, briefing)}</div></div>` : (isRunning && !liveStreams.length) ? `<div class="msg thinking">
      <div class="m-av">${J.avatar(a, 34)}</div>
      <div class="m-body">
        <div class="m-meta"><b>${esc(a.name)}</b><span>${J.t('arbeitet', 'working')}</span></div>
        ${activeParallel.length >= 2 ? renderParallelLanesHtml(activeParallel) : renderFokuszeileHtml(a.id, ensureChatMeta(a.id, J.thinkLbl))}
        ${askCard && J.renderApprovalCard ? `<div class="chat-acard-wrap">${J.renderApprovalCard(askCard)}</div>` : ''}
      </div>
    </div>` : '';
    return `<div class="chat">
      ${a.archived ? archiveBanner(a) : ''}<div class="msgs" data-chat="${J.S.chat}" data-keep="msgs" id="msgs">${th.map(msgHtml).join('')}${liveHtml}${thinkingHtml}${!th.length && !thinkingHtml && !isRunning && !a.archived ? `<div class="empty" style="text-align:center;padding:48px 20px"><div style="font-size:18px;font-weight:600;color:var(--text);margin-bottom:6px">${esc(greetingText())}</div><div class="small muted" style="margin-bottom:16px">Womit soll ${esc(a.name)} dir heute helfen? Nutze <code>/commands</code> oder <code>@agent</code>.</div><div class="row" style="justify-content:center;flex-wrap:wrap;gap:6px"><button class="btn sm" data-act="quick-ask" data-q="/briefing">Morning Briefing</button><button class="btn sm" data-act="quick-ask" data-q="/status">/status</button><button class="btn sm" data-act="quick-ask" data-q="/dream">/dream</button><button class="btn sm" data-act="quick-ask" data-q="/help">/help</button></div></div>` : ''}
      </div>
      <button type="button" class="btn sm chat-jump" id="chat-jump" data-act="chat-jump-end" hidden>${ic('chevd', 13)}${J.t('Zum Ende', 'Jump to end')}</button></div>`;
  },
  after: () => {
    const m = $('#msgs');
    if (m) {
      if (chatStickBottom) m.scrollTop = m.scrollHeight;
      if (!m.dataset.scrollWired) {
        m.dataset.scrollWired = '1';
        m.addEventListener('scroll', () => {
          const gap = m.scrollHeight - m.scrollTop - m.clientHeight;
          chatStickBottom = gap < 48;
          const btn = $('#chat-jump');
          if (btn) btn.hidden = gap <= 160;
        }, { passive: true });
      }
    }
    J.renderAsk();
  },
  context: () => { const a = current(); return a ? `<div class="card"><div class="lbl" style="margin-bottom:8px">Agent sandbox</div><div class="col small" style="gap:6px"><div class="row">${ic('shield', 13)}<span>${esc(a.sandbox)}</span></div><div class="row">${ic('folder', 13)}<span>${esc(a.scopes.join(', ') || 'No folders granted')}</span></div><div class="row">${ic('lock', 13)}<span>Credentials injected by the box, never visible to the agent</span></div></div></div>` : '<div class="card small muted">No active workspace agent.</div>'; },
  prd: {
    goal: 'Slack/Grok-style chat with the main Tandem agent and any number of role agents. Each agent has its own DM and its own sandbox. Main Tandem hands work to them with @mentions; the handoff runs as a Parallel Subagent.',
    functions: ['DM per agent; Main Tandem pinned on top', '+ New agent: name, role and avatar color', '@mention autocomplete → handoff card with live progress → result link', 'Tool steps shown as plain-language chips (never raw tool names)', '4 chat styles: Slack · Grok · Bubbles · Compact (Settings → Chat & Avatar)', 'Voice: orb in the composer starts Gemini Live; transcript lands in the thread'],
    data: ['Threads stored per agent in ~/Tandem/Data/sessions/<agent>/', 'Agent definitions in ~/Tandem/Agents/<slug>/AGENT.md (role, model, scopes, policy)'],
    notify: ['Typing indicator', 'Handoff card progress bar; toast when the subagent finishes', 'Unread badge on the agent in the sidebar'],
    context: ['activeView: "chat", agent id', 'Main Tandem also receives the last selection from other pages'],
    decisions: ['Q2 → C: DM per agent + @mention handoff', 'Each agent runs in its own Strands Box sandbox (Dogwood default-deny, credential injection)'],
    open: ['Can role agents message each other directly, or only through Main Tandem?'],
  },
});
J.act['chat-style'] = async (el) => { await J.set({ chat: el.dataset.v }); J.refresh(); };
J.act['handoff'] = el => {
  const input = $('#ask-in');
  const prefix = input.value && !/\s$/.test(input.value) ? ' ' : '';
  input.value += prefix + '@' + (el.dataset.name ? el.dataset.name + ' ' : '');
  input.focus();
  J.refreshMentions();
};
J.act['quick-ask'] = (el) => { const q = el.dataset.q || ''; if (!q) return; J.chatSend(q); };
J.act['brief-speak'] = (el) => {
  const txt = el.dataset.text || '';
  if (!txt || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(txt); u.lang = el.dataset.lang === 'en' ? 'en-US' : 'de-DE'; u.rate = 1.04;
  window.speechSynthesis.speak(u);
};
J.act['brief-dismiss'] = async (el) => {
  const id = el.dataset.m; window.speechSynthesis?.cancel();
  if (!id) { el.closest('.tcard')?.remove(); return; }
  await apply({ entity: 'message', op: 'delete', id }); J.renderStage(true);
};
function chatHeader() {
  const a = current();
  const create = `<button class="btn sm" data-dlg="agent" ${J.canCreateAgents ? '' : 'disabled'}>${ic('plus', 13)}${J.t('Neuer Agent', 'New agent')}</button>`;
  if (!a) return `<h1>Chat</h1><div class="chat-actions">${browserButton}${create}</div>`;
  const agentThreads = (THREAD_STATE.byAgent[a.id] || []).filter((th) => !th.archived);
  const activeTid = THREAD_STATE.active[a.id];
  const activeThread = agentThreads.find((th) => th.id === activeTid) || agentThreads[0];
  const threadBtn = agentThreads.length > 1
    ? `<button class="btn sm" data-act="chat-threads-pop" data-agent="${esc(a.id)}" aria-haspopup="menu" title="${J.t('Gespräche wechseln oder archivieren', 'Switch or archive threads')}">
        <span style="max-width:140px;overflow:hidden;text-overflow:ellipsis">${esc(activeThread?.title || 'Chat')}</span>
        <span class="pill" style="height:17px;padding:0 5px;font-size:10px">${agentThreads.length}</span>
        ${ic('chevd', 12)}
      </button>`
    : '';
  const newChatBtn = !a.archived
    ? `<button class="btn sm" data-act="chat-thread-new" data-agent="${esc(a.id)}" title="${J.t('Neuen Chat-Thread starten', 'Start a new chat thread')}">${ic('plus', 12)}${J.t('Neuer Chat', 'New chat')}</button>`
    : '';
  return `<div class="chat-identity">
    ${a.pinned ? J.orbSvg(32) : J.avatar(a, 30)}
    <h1 title="${esc(a.name)}">${esc(a.name)}</h1>
    <span class="pill a">${a.pinned ? 'Main' : 'Role agent'}</span>
    ${scopeChips(a)}
  </div>
  <div class="chat-actions">
    ${threadBtn}${newChatBtn}
    <button class="btn sm" data-act="chat-live-agents" title="${J.t('Aktive Tandem- & Orca-Agenten im Chat anzeigen', 'Show active Tandem & Orca agents in chat')}">${ic('layers', 13)}${J.t('Agenten', 'Agents')}</button>
    <button class="btn sm" data-act="chat-access" aria-haspopup="dialog">${ic('shield', 14)}${J.t('Zugriff', 'Access')}</button>
    ${browserButton}${create}${agentControls(a)}
  </div>`;
}
function renderThreadsPopoverHtml(aid, filter = '') {
  const list = (THREAD_STATE.byAgent[aid] || []).filter((th) => !th.archived);
  const activeTid = THREAD_STATE.active[aid] || list[0]?.id;
  const q = filter.trim().toLowerCase();
  const shown = q ? list.filter((th) => String(th.title || 'Chat').toLowerCase().includes(q)) : list;
  const searchHtml = list.length > 5
    ? `<div class="tpop-search"><input type="search" class="inp" data-in="chat-thread-filter" data-agent="${esc(aid)}" value="${esc(filter)}" placeholder="${J.t('Threads filtern …', 'Filter threads …')}" autocomplete="off"></div>`
    : '';
  const rowsHtml = shown.length
    ? shown.map((th) => {
      const on = th.id === activeTid;
      return `<div class="tpop-row ${on ? 'on' : ''}">
        <button type="button" class="pi sp" data-act="chat-thread-pick" data-agent="${esc(aid)}" data-tid="${esc(th.id)}">
          ${on ? ic('check', 13, 2.4) : ic('chat', 13)}
          <span class="sp" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(th.title || 'Chat')}</span>
        </button>
        ${!on && list.length > 1 ? `<button type="button" class="ib sm" data-act="chat-thread-arch" data-agent="${esc(aid)}" data-tid="${esc(th.id)}" title="${J.t('Thread archivieren', 'Archive thread')}" aria-label="${J.t('Thread archivieren', 'Archive thread')}">${ic('archive', 12)}</button>` : ''}
      </div>`;
    }).join('')
    : `<div class="tiny muted" style="padding:10px 8px">${J.t('Kein passender Thread.', 'No matching thread.')}</div>`;
  const pruneHtml = list.length > 8
    ? `<div class="pop-s"></div><button type="button" class="pi" data-act="chat-threads-prune" data-agent="${esc(aid)}">${ic('archive', 13)}<span class="sp">${J.t(`Ältere archivieren (${list.length - 5})`, `Archive older (${list.length - 5})`)}</span></button>`
    : '';
  return `<div class="pop-l">${J.t(`Chats (${list.length})`, `Threads (${list.length})`)}</div>
    ${searchHtml}
    <div class="tpop-list">${rowsHtml}</div>
    ${pruneHtml}
    <div class="pop-s"></div>
    <button type="button" class="pi" data-act="chat-thread-new" data-agent="${esc(aid)}">${ic('plus', 13)}<span class="sp">${J.t('Neuer Chat', 'New chat')}</span></button>`;
}
J.act['chat-threads-pop'] = (el) => {
  const aid = el.dataset.agent || current()?.id || 'main';
  J.pop(el, renderThreadsPopoverHtml(aid));
};
J.inp['chat-thread-filter'] = (el) => {
  const aid = el.dataset.agent || current()?.id || 'main';
  const pop = $('#pop');
  if (!pop) return;
  const val = el.value;
  pop.innerHTML = renderThreadsPopoverHtml(aid, val);
  const nextInp = pop.querySelector('[data-in="chat-thread-filter"]');
  if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(val.length, val.length); }
};
J.act['chat-thread-pick'] = async (el) => {
  J.popClose();
  const aid = el.dataset.agent || current()?.id || 'main';
  const tid = el.dataset.tid;
  if (!tid) return;
  try {
    await request('chat.thread_switch', { agent: aid, threadId: tid });
    THREAD_STATE.active[aid] = tid;
    await refresh('message');
    J.render();
  } catch (e) {
    J.toast({ kind: 'warn', title: J.t('Thread-Wechsel fehlgeschlagen', 'Could not switch thread'), body: e?.message || String(e) });
  }
};
J.act['chat-thread-arch'] = async (el) => {
  const aid = el.dataset.agent || current()?.id || 'main';
  const tid = el.dataset.tid;
  if (!tid) return;
  try {
    await request('chat.thread_archive', { threadId: tid, archived: true });
    THREAD_STATE.byAgent[aid] = (THREAD_STATE.byAgent[aid] || []).filter((th) => th.id !== tid);
    const pop = $('#pop');
    if (pop?.classList.contains('open')) pop.innerHTML = renderThreadsPopoverHtml(aid);
    J.render();
  } catch (e) {
    J.toast({ kind: 'warn', title: J.t('Archivieren fehlgeschlagen', 'Archive failed'), body: e?.message || String(e) });
  }
};
J.act['chat-threads-prune'] = async (el) => {
  J.popClose();
  const aid = el.dataset.agent || current()?.id || 'main';
  const list = (THREAD_STATE.byAgent[aid] || []).filter((th) => !th.archived);
  const activeTid = THREAD_STATE.active[aid];
  const toKeep = new Set([activeTid, ...list.slice(0, 5).map((th) => th.id)].filter(Boolean));
  const toArchive = list.filter((th) => !toKeep.has(th.id));
  for (const th of toArchive) {
    await request('chat.thread_archive', { threadId: th.id, archived: true }).catch(() => {});
  }
  THREAD_STATE.byAgent[aid] = list.filter((th) => toKeep.has(th.id));
  J.render();
  J.toast({ kind: 'ok', title: J.t(`${toArchive.length} ältere Threads archiviert`, `${toArchive.length} older threads archived`) });
};
J.act['chat-thread-new'] = async (el) => {
  J.popClose();
  const aid = el.dataset.agent || current()?.id || 'main';
  const now = new Date();
  const stamp = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}. ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  try {
    const res = await request('chat.thread_create', { agent: aid, title: `Chat · ${stamp}`, switch: true });
    if (res?.thread?.id) THREAD_STATE.active[aid] = res.thread.id;
    loadAgentThreads(aid, true);
    await refresh('message');
    J.render();
    J.toast({ kind: 'ok', title: J.t('Neuer Chat gestartet', 'New chat started'), body: J.t('Oben kannst du jederzeit zwischen Threads wechseln.', 'Switch between threads at the top anytime.') });
  } catch (e) {
    J.toast({ kind: 'warn', title: J.t('Thread konnte nicht erstellt werden', 'Could not create thread'), body: e?.message || String(e) });
  }
};

function effectiveScopeOf(a) {
  const scope = { ...(a?.scope || {}) };
  const isMain = !!(a?.pinned || a?.id === 'main');
  const readList = Array.isArray(scope.read) ? [...scope.read] : (scope.read ? [String(scope.read)] : (isMain ? ['.'] : []));
  const writeList = Array.isArray(scope.write) ? [...scope.write] : (scope.write ? [String(scope.write)] : (isMain ? ['Prepared', 'Memory'] : []));
  const allowSecrets = Array.isArray(scope.allow_secrets) ? [...scope.allow_secrets] : [];
  return {
    ...scope,
    read: readList,
    write: writeList,
    network: isMain ? scope.network !== false : scope.network === true,
    terminal: isMain ? scope.terminal !== false : scope.terminal === true,
    machine_read: isMain ? (scope.machine_read !== false && (scope.machine_read === true || readList.includes('.'))) : scope.machine_read === true,
    worktree: scope.worktree === true,
    allow_secrets: allowSecrets,
  };
}

function sandboxProfileOf(a) {
  const isMain = !!(a?.pinned || a?.id === 'main');
  const scope = effectiveScopeOf(a);
  const os = hostOsLabel();
  const raw = String(a?.sandbox?.policy || a?.sandbox || '').toLowerCase();
  if (!scope.network && !scope.terminal && !scope.machine_read) {
    return { key: 'strict', label: 'Strikt · Offline', cls: 'g', desc: 'Nur Lesen · kein Terminal, kein Netzwerk' };
  }
  if (scope.terminal && scope.machine_read) {
    return { key: 'host_cli', label: `${os} · Direkt`, cls: 'a', desc: 'Lokale Ordner, Terminal & CLI-Tools · Geheimnisse geschützt' };
  }
  if (!isMain && scope.terminal && scope.worktree) {
    return { key: 'coding', label: 'Coding · Worktree', cls: 'a', desc: 'Projektordner + Terminal + isolierter Git-Branch' };
  }
  if (raw.includes('direct') && !isMain) {
    return { key: 'host_cli', label: `${os} · Direkt`, cls: 'r', desc: 'Keine OS-Sandbox (Umgebung bereinigt)' };
  }
  if (scope.network || scope.terminal) {
    return { key: 'workspace', label: 'Workspace · Proxy', cls: 'y', desc: 'Projektordner + Egress-Allowlist' };
  }
  return { key: 'strict', label: 'Seatbelt · Offline', cls: 'g', desc: 'Lokale Sandbox · kein Netzwerk' };
}

const SECRET_OPTINS = [
  { id: 'env', label: '.env', desc: 'Lokale Projekt-Konfiguration & Umgebungsvariablen' },
  { id: 'ssh', label: '~/.ssh', desc: 'SSH-Schlüssel für Git/Server-Zugriffe' },
  { id: 'aws', label: '~/.aws', desc: 'AWS-Profile & CLI-Konfiguration' },
  { id: 'keychains', label: 'Keychains', desc: 'System-Schlüsselbund für lokale CLI-Logins' },
  { id: 'sources', label: 'sources/', desc: 'Schreibzugriff auf Roh-Quellen im Second Brain' },
];

function formatScopePath(p) {
  const s = String(p || '').trim();
  if (!s) return '–';
  if (s === '.') return 'Workspace (~/Tandem)';
  if (/^\/Users\/[^/]+\//.test(s)) return '~/' + s.replace(/^\/Users\/[^/]+\//, '');
  if (/^\/Users\/[^/]+$/.test(s)) return '~';
  return s;
}

function scopeChips(a) {
  const project = a.project && J.projects?.list.find(p => p.id === a.project);
  const context = (a.context || [])[0];
  const sb = sandboxProfileOf(a);
  const chip = (key, text, icon = '') =>
    `<span class="chip" data-chip="${key}" title="${esc(text)}">${icon}<span>${esc(text)}</span></span>`;
  const parts = [];
  if (a.pinned) parts.push(chip('folder', 'Workspace', ic('folder', 14)));
  else {
    if (a.harness) parts.push(chip('harness', a.harnessName || a.harness, J.harnessLogo(a.harness, 14)));
    if (a.model) parts.push(chip('model', a.model === a.harness ? 'Harness default' : a.model.slice(a.model.indexOf(':') + 1)));
    if (a.harness) parts.push(chip('folder', project ? project.name + '/' : a.project || 'Chat only', ic('folder', 14)));
    if (context) parts.push(chip('context', context, ic('pin', 12)));
  }
  parts.push(`<span class="pill ${sb.cls}" data-chip="sandbox" title="${esc(sb.desc)}">${esc(sb.label)}</span>`);
  return `<div class="scope">${parts.join('')}</div>`;
}

J.act['chat-access'] = () => {
  const a = current();
  if (!a) return;
  const isMain = !!(a.pinned || a.id === 'main');
  const os = hostOsLabel();
  let scope = effectiveScopeOf(a);
  let secretsOpen = scope.allow_secrets.length > 0;
  let pendingSecret = null; // category id awaiting explicit confirmation click
  const dlg = document.createElement('dialog');
  dlg.className = 'chat-access';
  dlg.setAttribute('aria-label', 'Zugriff');

  const pathChipsHtml = (list, kind, { extraMachine = false } = {}) => {
    const items = [];
    if (extraMachine) {
      items.push(`<span class="ca-path-chip accent" title="Alle nicht-sensiblen Ordner im Home-Verzeichnis">${ic('folder', 11)}<span>~/ (Lokale Ordner)</span></span>`);
    }
    for (const raw of list) {
      const removable = !(isMain && (raw === '.' || raw === 'Prepared' || raw === 'Memory'));
      items.push(`<span class="ca-path-chip" title="${esc(raw)}">${ic('folder', 11)}<span>${esc(formatScopePath(raw))}</span>${removable ? `<span class="ca-rm" role="button" tabindex="0" data-scope-rm="${kind}" data-path="${esc(raw)}" aria-label="Ordner entfernen" title="Entfernen">${ic('x', 10)}</span>` : ''}</span>`);
    }
    return items.length ? items.join('') : '<span class="tiny muted">Keine Ordner freigegeben</span>';
  };

  const renderDialog = () => {
    const sb = sandboxProfileOf({ ...a, scope });
    const netLabel = scope.network ? 'Erlaubt' : 'Gesperrt';
    const termLabel = scope.terminal ? 'Erlaubt' : 'Gesperrt';
    const macLabel = scope.machine_read ? 'Erlaubt' : 'Nur Workspace';
    const canPick = !!globalThis.__TAURI__?.core;
    const projects = J.projects?.list || [];
    const allowedSet = new Set(scope.allow_secrets || []);

    const presets = [
      { id: 'strict', icon: 'lock', title: 'Strikt Offline', sub: 'Nur Lesen, kein Terminal, kein Netzwerk' },
      { id: 'workspace', icon: 'folder', title: 'Workspace', sub: 'Projektordner + Terminal + Proxy-Web' },
      { id: 'host_cli', icon: 'terminal', title: `${os} & CLI`, sub: 'Lokale Ordner, Terminal, CLIs & Web' },
      ...(!isMain ? [{ id: 'coding', icon: 'git', title: 'Coding', sub: 'Projekt + Worktree + Terminal + Web' }] : []),
    ];

    dlg.innerHTML = `<div class="ca-head">
        <div class="ca-id">
          ${isMain ? J.orbSvg(32) : J.avatar(a, 32)}
          <div class="ca-titles">
            <h2>${esc(a.name)} · Zugriff</h2>
            <span class="ca-sub">${esc(isMain ? `Haupt-Agent · ${os} & Workspace` : (a.role || 'Rollen-Agent'))}</span>
          </div>
        </div>
        <span class="pill ${sb.cls}" data-chip="sandbox-pill">${ic('shield', 11)}${esc(sb.label)}</span>
        <span class="ca-x" role="button" tabindex="0" data-ca-close aria-label="×">${ic('x', 14)}</span>
      </div>

      <div class="ca-section">
        <div class="lbl">Vertrauensstufe (1-Klick)</div>
        <div class="ca-presets ${presets.length === 4 ? 'p4' : ''}" role="group" aria-label="Vertrauensstufe">
          ${presets.map((p) => `<span class="ca-preset ${sb.key === p.id ? 'on' : ''}" role="button" tabindex="0" data-ca-preset="${p.id}">
            <span class="ca-preset-top">${ic(p.icon, 12)}<b>${esc(p.title)}</b></span>
            <small>${esc(p.sub)}</small>
          </span>`).join('')}
        </div>
      </div>

      <div class="ca-section">
        <div class="lbl">Einzelrechte</div>
        <div class="ca-card" role="group" aria-label="Berechtigungen anpassen">
          <label class="ca-row ${scope.machine_read ? 'is-on' : ''}">
            <span class="ca-ric">${ic('folder', 14)}</span>
            <div class="ca-row-txt">
              <div class="ca-row-h"><b>Lokale Ordner lesen</b><span class="ca-state ${scope.machine_read ? 'on' : ''}" data-chip="machine_read">${esc(macLabel)}</span></div>
              <small>Dateien &amp; Ordner im Benutzerverzeichnis durchsuchen</small>
            </div>
            <span class="ca-sw"><input type="checkbox" data-scope-toggle="machine_read"${scope.machine_read ? ' checked' : ''}><span class="tog ${scope.machine_read ? 'on' : ''}" aria-hidden="true"></span></span>
          </label>
          <label class="ca-row ${scope.terminal ? 'is-on' : ''}">
            <span class="ca-ric">${ic('terminal', 14)}</span>
            <div class="ca-row-txt">
              <div class="ca-row-h"><b>Terminal &amp; lokale CLIs</b><span class="ca-state ${scope.terminal ? 'on' : ''}" data-chip="terminal">${esc(termLabel)}</span></div>
              <small>Shell-Befehle &amp; installierte CLI-Werkzeuge ausführen</small>
            </div>
            <span class="ca-sw"><input type="checkbox" aria-label="Terminal erlauben" data-scope-toggle="terminal"${scope.terminal ? ' checked' : ''}><span class="tog ${scope.terminal ? 'on' : ''}" aria-hidden="true"></span></span>
          </label>
          <label class="ca-row ${scope.network ? 'is-on' : ''}">
            <span class="ca-ric">${ic('globe', 14)}</span>
            <div class="ca-row-txt">
              <div class="ca-row-h"><b>Netzwerk &amp; Web</b><span class="ca-state ${scope.network ? 'on' : ''}" data-chip="network">${esc(netLabel)}</span></div>
              <small>${isMain ? 'Web-Suche, externe Dienste &amp; verbundene Werkzeuge' : 'Egress-Proxy (Allowlist) für Web- &amp; externe Tools'}</small>
            </div>
            <span class="ca-sw"><input type="checkbox" aria-label="Netzwerk erlauben" data-scope-toggle="network"${scope.network ? ' checked' : ''}><span class="tog ${scope.network ? 'on' : ''}" aria-hidden="true"></span></span>
          </label>
          ${!isMain ? `<label class="ca-row ${scope.worktree ? 'is-on' : ''}">
            <span class="ca-ric">${ic('git', 14)}</span>
            <div class="ca-row-txt">
              <div class="ca-row-h"><b>Git Worktree-Isolation</b><span class="ca-state ${scope.worktree ? 'on' : ''}" data-chip="worktree">${scope.worktree ? 'Aktiv' : 'Direkt'}</span></div>
              <small>Änderungen laufen isoliert auf eigenem Branch pro Lauf</small>
            </div>
            <span class="ca-sw"><input type="checkbox" data-scope-toggle="worktree"${scope.worktree ? ' checked' : ''}><span class="tog ${scope.worktree ? 'on' : ''}" aria-hidden="true"></span></span>
          </label>` : ''}
        </div>
      </div>

      <div class="ca-section">
        <div class="lbl">Ordner &amp; Schreibrechte</div>
        <div class="ca-card ca-folders">
          <div class="ca-frow">
            <span class="ca-flbl">Lesen</span>
            <div class="ca-chips" data-chip="read">${pathChipsHtml(scope.read, 'read', { extraMachine: scope.machine_read })}</div>
          </div>
          <div class="ca-frow">
            <span class="ca-flbl">Schreiben</span>
            <div class="ca-chips" data-chip="write">${pathChipsHtml(scope.write, 'write')}</div>
          </div>
          ${projects.length ? `<div class="ca-add">
            <select class="ca-mode-sel ca-proj-sel" data-ca-proj aria-label="Projektordner wählen">
              <option value="">Projektordner hinzufügen…</option>
              ${projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}/</option>`).join('')}
            </select>
            <select class="ca-mode-sel" data-ca-proj-mode aria-label="Projekt-Zugriffsart">
              <option value="read">Lesen</option>
              <option value="write">Schreiben</option>
            </select>
            <span class="btn sm ca-act-btn" role="button" tabindex="0" data-ca-proj-add>${ic('plus', 12)}Projekt</span>
          </div>` : ''}
          <div class="ca-add">
            <input type="text" class="inp ca-path-in" data-ca-path placeholder="~/Projekte/…" aria-label="Ordnerpfad hinzufügen">
            <select class="ca-mode-sel" data-ca-mode aria-label="Zugriffsart">
              <option value="read">Lesen</option>
              <option value="write">Schreiben</option>
            </select>
            ${canPick ? `<span class="btn sm ca-act-btn" role="button" tabindex="0" data-ca-pick title="Ordner wählen">${ic('folder', 12)}</span>` : ''}
            <span class="btn sm ca-act-btn" role="button" tabindex="0" data-ca-add>${ic('plus', 12)}Hinzufügen</span>
          </div>
        </div>
      </div>

      <div class="ca-guard-box">
        <div class="ca-guard" role="button" tabindex="0" data-ca-sec-toggle>
          ${ic('lock', 13)}
          <span class="sp" data-chip="protection">
            ${allowedSet.size
              ? `Geschützt (Opt-in aktiv: ${[...allowedSet].map((c) => `<code>${esc(c)}</code>`).join(', ')})`
              : '<code>~/.ssh</code>, <code>~/.aws</code>, <code>Keychains</code>, <code>.env</code> &amp; <code>sources/</code> sind gesperrt.'}
          </span>
          <span class="ca-sec-link">${secretsOpen ? 'Ausblenden' : 'Für Coding anpassen'} ${ic('chevd', 11)}</span>
        </div>
        ${secretsOpen ? `<div class="ca-sec-panel">
          <div class="tiny muted">Nur nach ausdrücklicher Zustimmung für Coding-Agenten freigeben:</div>
          <div class="ca-sec-chips">
            ${SECRET_OPTINS.map((item) => {
              const on = allowedSet.has(item.id);
              const asking = pendingSecret === item.id;
              return `<span class="ca-sec-item ${on ? 'on' : ''} ${asking ? 'asking' : ''}" role="button" tabindex="0" data-ca-secret="${item.id}" title="${esc(item.desc)}">
                ${ic(on ? 'check' : 'lock', 11)}
                <span>${esc(item.label)}</span>
                <small>${asking ? 'Zustimmen?' : on ? 'Freigegeben' : 'Gesperrt'}</small>
              </span>`;
            }).join('')}
          </div>
          ${pendingSecret ? `<div class="ca-sec-confirm">
            <span>Wirklich <code>${esc(SECRET_OPTINS.find((x) => x.id === pendingSecret)?.label || pendingSecret)}</code> für <b>${esc(a.name)}</b> freigeben?</span>
            <span class="btn xs p ca-act-btn" role="button" tabindex="0" data-ca-secret-ok="${esc(pendingSecret)}">Zustimmen &amp; freigeben</span>
            <span class="btn xs ca-act-btn" role="button" tabindex="0" data-ca-secret-cancel>Abbrechen</span>
          </div>` : ''}
        </div>` : ''}
      </div>

      <div class="ca-foot">
        <p>${isMain ? 'Gilt für aktuelle &amp; neue Chats. Externe Aktionen erfordern weiterhin eine Freigabe.' : 'Gilt ab dem nächsten Lauf. Externe Aktionen erfordern weiterhin eine Freigabe.'}</p>
        <form method="dialog"><button class="btn sm p">Schließen</button></form>
      </div>`;

    const applyScopePatch = async (patch, toastMsg) => {
      const inputs = [...dlg.querySelectorAll('[data-scope-toggle]')];
      inputs.forEach((el) => { el.disabled = true; });
      try {
        const res = await request('agents.set_scope', { id: a.id, ...patch });
        a.scope = res?.scope || { ...scope, ...patch };
        scope = effectiveScopeOf(a);
        pendingSecret = null;
        renderDialog();
        await refresh('agent');
        J.render();
        if (toastMsg) J.toast({ kind: 'ok', title: 'Zugriff aktualisiert', body: toastMsg });
      } catch (error) {
        pendingSecret = null;
        renderDialog();
        J.toast({ kind: 'warn', title: 'Zugriff konnte nicht geändert werden', body: error?.message || String(error) });
      }
    };

    dlg.querySelector('[data-ca-close]')?.addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-ca-close]')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); dlg.close(); } });

    dlg.querySelectorAll('[data-ca-preset]').forEach((btn) => {
      const pickPreset = () => {
        const pid = btn.dataset.caPreset;
        if (pid === 'strict') applyScopePatch({ machine_read: false, terminal: false, network: false, ...(isMain ? {} : { worktree: false }) }, `${a.name}: Strikt Offline aktiviert.`);
        else if (pid === 'workspace') applyScopePatch({ machine_read: false, terminal: true, network: true }, `${a.name}: Workspace-Modus aktiviert.`);
        else if (pid === 'host_cli') applyScopePatch({ machine_read: true, terminal: true, network: true }, `${a.name}: ${os} & CLI aktiviert.`);
        else if (pid === 'coding') applyScopePatch({ machine_read: false, terminal: true, network: true, worktree: true }, `${a.name}: Coding-Modus (mit Git Worktree) aktiviert.`);
      };
      btn.addEventListener('click', pickPreset);
      btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickPreset(); } });
    });

    dlg.querySelectorAll('[data-scope-toggle]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.scopeToggle;
        const desired = input.checked;
        const names = { network: 'Netzwerk', terminal: 'Terminal & CLIs', machine_read: 'Lokale Ordner lesen', worktree: 'Git Worktree' };
        applyScopePatch({ [key]: desired }, `${a.name}: ${names[key] || key} ${desired ? 'aktiviert' : 'gesperrt'}.`);
      });
    });

    dlg.querySelectorAll('[data-scope-rm]').forEach((rm) => {
      const remove = () => {
        const kind = rm.dataset.scopeRm;
        const path = rm.dataset.path;
        if (!path) return;
        applyScopePatch({ [kind === 'write' ? 'remove_write' : 'remove_read']: path }, `${formatScopePath(path)} entfernt.`);
      };
      rm.addEventListener('click', remove);
      rm.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); remove(); } });
    });

    const addProject = () => {
      const pid = dlg.querySelector('[data-ca-proj]')?.value;
      const mode = dlg.querySelector('[data-ca-proj-mode]')?.value || 'read';
      if (!pid) return;
      const proj = projects.find((p) => p.id === pid);
      applyScopePatch({ add_project: pid, project_mode: mode }, `Projekt ${proj?.name || pid} (${mode === 'write' ? 'Schreiben' : 'Lesen'}) freigegeben.`);
    };
    dlg.querySelector('[data-ca-proj-add]')?.addEventListener('click', addProject);

    const addFolder = () => {
      const inp = dlg.querySelector('[data-ca-path]');
      const mode = dlg.querySelector('[data-ca-mode]')?.value || 'read';
      const val = (inp?.value || '').trim();
      if (!val) { inp?.focus(); return; }
      applyScopePatch(
        mode === 'write' ? { add_read: val, add_write: val } : { add_read: val },
        `${formatScopePath(val)} (${mode === 'write' ? 'Lesen & Schreiben' : 'Lesen'}) freigegeben.`,
      );
    };
    dlg.querySelector('[data-ca-add]')?.addEventListener('click', addFolder);
    dlg.querySelector('[data-ca-add]')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addFolder(); } });
    dlg.querySelector('[data-ca-path]')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFolder(); } });

    const pickEl = dlg.querySelector('[data-ca-pick]');
    if (pickEl) {
      const pick = async () => {
        try {
          const picked = await globalThis.__TAURI__.core.invoke('pick_folder');
          if (picked) {
            const inp = dlg.querySelector('[data-ca-path]');
            if (inp) inp.value = String(picked);
            addFolder();
          }
        } catch { /* cancelled */ }
      };
      pickEl.addEventListener('click', pick);
    }

    const secToggle = dlg.querySelector('[data-ca-sec-toggle]');
    secToggle?.addEventListener('click', () => {
      secretsOpen = !secretsOpen;
      pendingSecret = null;
      renderDialog();
      if (secretsOpen) dlg.querySelector('.ca-sec-panel')?.scrollIntoView({ block: 'nearest' });
    });
    dlg.querySelectorAll('[data-ca-secret]').forEach((el) => {
      el.addEventListener('click', () => {
        const cat = el.dataset.caSecret;
        if (allowedSet.has(cat)) {
          const next = [...allowedSet].filter((x) => x !== cat);
          applyScopePatch({ allow_secrets: next, confirmed: true }, `${cat} wieder gesperrt.`);
        } else {
          pendingSecret = cat;
          renderDialog();
          dlg.querySelector('.ca-sec-confirm')?.scrollIntoView({ block: 'nearest' });
        }
      });
    });
    dlg.querySelector('[data-ca-secret-ok]')?.addEventListener('click', (e) => {
      const cat = e.currentTarget.dataset.caSecretOk;
      const next = [...new Set([...allowedSet, cat])];
      applyScopePatch({ allow_secrets: next, confirmed: true }, `${cat} nach Zustimmung für ${a.name} freigegeben.`);
    });
    dlg.querySelector('[data-ca-secret-cancel]')?.addEventListener('click', () => {
      pendingSecret = null;
      renderDialog();
    });
  };

  renderDialog();
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove(), { once: true });
  dlg.addEventListener('keydown', e => e.stopPropagation());
  document.body.append(dlg);
  dlg.showModal();
};
function agentControls(a) {
  if (a.pinned || !a.harness) return '';
  const running = a.status === 'running' || !!J.agentRuns[a.id];
  return `${running ? `<button class="stopbtn" data-act="agent-stop" data-agent="${esc(a.id)}" title="Stop this run"><i></i>Stop</button>` : ''}${a.archived ? '' : `<button class="btn sm ghost" data-act="agent-archive" data-agent="${esc(a.id)}" title="Archive: pauses its automations, keeps its folder and history">${ic('archive', 12)}Archive</button>`}`;
}
function archiveBanner(a) {
  return `<div class="arch-banner" role="status">${ic('archive', 14)}<span class="sp"><b>${esc(a.name)} is archived.</b> Its automations are paused and it starts no runs. History and folder stay.</span><button class="btn xs p" data-act="agent-restore" data-agent="${esc(a.id)}">Restore</button></div>`;
}
J.act['agent-stop'] = async (el) => {
  const id = el.dataset.agent, runId = J.agentRuns[id] || Object.entries(J.chatRunThreads).reverse().find(([, thread]) => thread === id)?.[0];
  if (!runId) { J.toast({ kind: 'warn', title: 'No run to stop' }); return; }
  try {
    await request('runs.cancel', { runId });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not stop the run', body: error?.message || String(error) });
    return;
  }
  delete J.agentRuns[id]; delete J.chatStreams[runId];
  if (J.typing === id) J.typing = null;
  await refresh('agent', 'message'); J.render();
  J.toast({ kind: 'ok', title: 'Run stopped', body: `${nameOf(id)} stopped. Nothing it had not finished was sent.` });
};
J.act['ctx-clear'] = async (el) => {
  try {
    await request('agents.set_context', { id: el.dataset.agent, path: null });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not unpin', body: error?.message || String(error) }); return;
  }
  await refresh('agent'); J.render();
};
J.act['agent-archive'] = async (el) => {
  const id = el.dataset.agent;
  try {
    await request('agents.archive', { id });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not archive', body: error?.message || String(error) }); return;
  }
  J.S.archOpen = true;
  await refresh('agent', 'automation'); J.render();
  J.toast({ kind: 'ok', title: `${nameOf(id)} archived`, body: 'Its automations are paused until you restore it.' });
};
J.act['agent-restore'] = async (el) => {
  const id = el.dataset.agent;
  try {
    await request('agents.restore', { id });
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Could not restore', body: error?.message || String(error) }); return;
  }
  await refresh('agent', 'automation'); J.render();
  J.toast({ kind: 'ok', title: `${nameOf(id)} is back`, body: 'The automations archiving paused run again.' });
};

// The spawn dialog (§18 agents.create v2, design stage-mode #dialog). Harness rows and models load once per open.
const HARNESSES = [['claude-code', 'Claude Code'], ['codex', 'Codex CLI'], ['gemini-cli', 'Gemini CLI'], ['deepagents', 'Deep Agents']];
const AVATAR_COLORS = [
  ['#4F46E5', '<i class="c-dot" style="background:#4F46E5"></i>Indigo'],
  ['#DB2777', '<i class="c-dot" style="background:#DB2777"></i>Pink'],
  ['#059669', '<i class="c-dot" style="background:#059669"></i>Green'],
  ['#D97706', '<i class="c-dot" style="background:#D97706"></i>Amber'],
];
const spawn = { rows: null, models: {}, gitAvailable: true, gitChecked: false, loading: new Set() };
const harnessRow = (id) => (spawn.rows || []).find((r) => r.k === id || (J.HARNESS_LOGO[id] && r.logo === J.HARNESS_LOGO[id]));
const installed = (id) => id === 'deepagents' || !!harnessRow(id)?.ver;
const spawnOpen = () => !!document.querySelector('#dlg [data-k="harness"]');
function reopen() { if (spawnOpen()) J.dialog('agent', { ...spawnData, ...J.dlgVals(), _nofocus: 1 }); }
let spawnData = {};
function loadRows() {
  if (!spawn.gitChecked && !spawn.loading.has('git')) {
    spawn.loading.add('git');
    request('workspace.health', {}).then((res) => {
      if (res && typeof res.gitAvailable === 'boolean') spawn.gitAvailable = res.gitAvailable;
      spawn.gitChecked = true;
    }).catch(() => { spawn.gitChecked = true; }).finally(() => { spawn.loading.delete('git'); reopen(); });
  }
  if (spawn.rows || spawn.loading.has('rows')) return;
  spawn.loading.add('rows');
  request('harness.list', { refresh: true }).then((rows) => { spawn.rows = Array.isArray(rows) ? rows : []; }).catch(() => { spawn.rows = []; }).finally(() => { spawn.loading.delete('rows'); reopen(); });
}
function loadModels(harness) {
  if (spawn.models[harness] || spawn.loading.has(harness)) return;
  spawn.loading.add(harness);
  request('harness.models', { harness }).then((rows) => { spawn.models[harness] = Array.isArray(rows) ? rows : []; }).catch(() => { spawn.models[harness] = []; }).finally(() => { spawn.loading.delete(harness); reopen(); });
}
on('harness', () => { spawn.rows = null; loadRows(); });
on('auth', () => { spawn.rows = null; spawn.models = {}; });
J.resetHarnesses = () => { spawn.rows = null; spawn.models = {}; };
function tile([id, name]) {
  const row = harnessRow(id);
  const loginShort = (row?.login || '').replace(/^System CLI:\s*/i, '').replace(/\s*·\s*Tandem.*$/i, '').trim();
  const detailParts = [row?.ver ? `v${row.ver}` : 'installed', loginShort].filter(Boolean);
  const fullTip = [row?.ver ? `installed · ${row.ver}` : '', row?.login || ''].filter(Boolean).join(' · ');
  const state = id === 'deepagents'
    ? '<span class="ok">●</span><span class="hz-st">built in</span>'
    : !spawn.rows
      ? '<span class="hz-st">checking…</span>'
      : row?.ver
        ? `<span class="ok">●</span><span class="hz-st" title="${esc(fullTip)}">${esc(detailParts.join(' · '))}</span>`
        : '<span class="miss">●</span><span class="hz-st">not installed</span>';
  return [id, `<span class="lg">${J.harnessLogo(id, 18)}</span><span class="hz-meta"><b>${esc(name)}</b><small>${state}</small></span>`];
}
function accessLines(v) {
  const project = J.projects?.list.find((p) => p.id === v.project);
  const customFolder = (v.folder || '').trim();
  const context = v.project && v.project === spawnData.project ? spawnData.context : '';
  const line = (icon, text) => `<div class="row">${ic(icon, 12)}<span>${text}</span></div>`;
  const folderLine = project
    ? line('eye', `Reads <b>${esc(project.name)}/</b>`) + line('pencil', `Drafts only in <b>${esc(project.name)}/research/</b> · sources/ stays read-only`)
    : customFolder
      ? line('eye', `Works in <b class="mono">${esc(customFolder)}</b>${v.worktree === 'on' && spawn.gitAvailable ? ' (isolated Git worktree per task)' : ''}`)
      : line('chat', 'Chat only · no folder access');
  const perms = (v.network !== 'on' && v.terminal !== 'on')
    ? 'No network, mail or terminal'
    : [v.network === 'on' ? 'Network on' : 'No network', v.terminal === 'on' ? 'Terminal on' : 'No terminal'].join(' · ');
  const wtHint = v.worktree === 'on' && !customFolder && !project
    ? line('info', 'Git worktree isolation applies once you pick a Git folder (normal folders work without Git).')
    : '';
  return `<div class="access" data-access>${folderLine}${line('lock', `${perms} · anything outside goes through an approval card`)}${wtHint}${context ? line('pin', `Starts with <b class="mono">${esc(context)}</b> as context`) : ''}</div>`;
}
J.dlg('agent', {
  page: 'chat', title: 'New agent', sub: 'Pick where it runs, which model it uses and which folder it may read.', wide: true,
  tool: 'agents.create(name, role, harness, model?, project?, folder?, worktree?, network?, terminal?, context?, color)', ok_label: 'Create agent', gate: 'Folder rights come from the project or chosen folder; anything else needs your approval.',
  fields: (data) => {
    spawnData = data;
    loadRows();
    // Until you pick a tile the default follows what is installed (the rows load after the dialog opens).
    const auto = !data.harness || data.harness === data._auto;
    const harness = auto ? (['claude-code', 'codex', 'gemini-cli'].find(id => installed(id) && harnessRow(id)?.signedIn === true) || (installed('claude-code') && harnessRow('claude-code')?.signedIn == null ? 'claude-code' : 'deepagents')) : data.harness;
    if (auto) data._auto = data.harness = harness;
    loadModels(harness);
    const models = spawn.models[harness];
    const modelOpts = models ? [...(harness === 'deepagents' ? [] : [['', 'Harness default']]), ...models.map((m) => [m.id, m.name || m.id])] : [['', 'Loading models…']];
    const row = harnessRow(harness);
    const projects = J.projects?.list || [];
    const gitField = spawn.gitAvailable
      ? { k: 'worktree', label: 'Git worktree isolation', type: 'seg', rerender: true, opts: [['off', 'Off'], ['on', 'Worktree per task']], val: data.worktree || 'off' }
      : { type: 'html', html: '<label class="fld">Git worktree isolation<div class="git-note" title="Install Git to isolate runs on separate branches. Normal folders work without Git.">Git not installed · direct folder mode</div></label>' };
    return [
      { type: 'row', items: [{ k: 'name', label: 'Name', ph: 'e.g. Verein Butler' }, { k: 'role', label: 'Role', val: 'Drafts replies for a project' }] },
      { k: 'task', label: 'Start in background (optional)', ph: 'First task for this agent' },
      { k: 'harness', label: 'Harness', type: 'seg', cls: 'hz', rerender: true, val: harness, opts: HARNESSES.map(tile) },
      ...(installed(harness) || !spawn.rows ? [] : [{ type: 'html', html: `<div class="install" data-install>${ic('download', 14)}<span class="sp">${esc(HARNESSES.find(([id]) => id === harness)[1])} is not installed.${row?.inst ? ` <code class="mono">${esc(row.inst)}</code>` : ''}</span>${row ? `<button type="button" class="btn xs" data-act="harness-install" data-name="${esc(row.k)}">${row.installing ? 'Installing…' : 'Install'}</button>` : ''}</div>` }]),
      { type: 'row', items: [
        { k: 'model', label: 'Model', type: 'select', opts: modelOpts, val: harness === 'deepagents' ? modelOpts[0]?.[0] : '' },
        { k: 'project', label: 'Folder', type: 'select', rerender: true, opts: [['', 'No folder · chat only'], ...projects.map((p) => [p.id, p.name])], val: data.project || '' },
      ] },
      ...(data.project ? [] : [{ type: 'row', items: [
        { k: 'folder', label: 'Or any folder on this Mac (optional)', ph: '/path/to/folder or git repo', val: data.folder || '' },
        { type: 'html', html: `<label class="fld">&nbsp;<button type="button" class="btn sm" style="height:34px;justify-content:center" data-act="pick-agent-folder">${ic('folder', 13)}Choose folder…</button></label>` },
      ] }]),
      { type: 'row', items: [
        gitField,
        { k: 'network', label: 'Internet / Web', type: 'seg', rerender: true, opts: [['off', 'Off'], ['on', 'Allow']], val: data.network || 'off' },
        { k: 'terminal', label: 'Terminal / Tests', type: 'seg', rerender: true, opts: [['off', 'Off'], ['on', 'Allow']], val: data.terminal || 'off' },
      ] },
      { k: 'color', label: 'Avatar color', type: 'seg', opts: AVATAR_COLORS, val: '#4F46E5' },
    ];
  },
  live: (v) => accessLines(v),
  async ok(v, data) {
    const name = (v.name || '').trim();
    if (!name) { J.toast({ kind: 'warn', title: 'Enter a name' }); return false; }
    // Still checking: the brain decides (its harness_missing brings the install command).
    if (spawn.rows && !installed(v.harness)) { J.toast({ kind: 'warn', title: 'Install the harness first', body: harnessRow(v.harness)?.inst || '' }); return false; }
    if (harnessRow(v.harness)?.signedIn === false) {
      J.toast({ kind: 'warn', title: 'Sign in under Settings → Models first' }); return false;
    }
    const args = { name, role: v.role, harness: v.harness, color: v.color };
    if (v.model) args.model = v.model;
    if (v.project) args.project = v.project;
    else if (v.folder?.trim()) args.folder = v.folder.trim();
    if (v.worktree === 'on' && spawn.gitAvailable) args.worktree = true;
    if (v.network === 'on') args.network = true;
    if (v.terminal === 'on') args.terminal = true;
    if (v.project && v.project === data.project && data.context) args.context = data.context;
    let a;
    try {
      a = await request('agents.create', args);
    } catch (error) {
      J.toast({ kind: 'warn', title: 'Could not create agent', body: error.install ? `${error.message} · ${error.install}` : error.message });
      return false;
    }
    if (v.task?.trim() && !a.card) {
      try {
        const { runId } = await request('chat.send', { agent: a.id, text: v.task.trim(), via: 'workspace' });
        J.agentRuns[a.id] = runId;
      }
      catch (error) {
        await refresh('agent', 'message', 'card');
        J.go('chat', { agent: a.id });
        J.toast({ kind: 'warn', title: 'Agent created · start failed', body: error.message });
        return;
      }
    }
    await refresh('agent', 'message', 'card');
    J.go('chat', { agent: a.id });
    J.toast({ kind: 'ok', title: 'Agent created', body: a.card ? `${name} is ready. Its context file is outside the project: approve access in Prepared for you.` : `${name} is ready for @mentions.` });
  },
});
J.act['pick-agent-folder'] = async () => {
  const core = globalThis.__TAURI__?.core;
  if (!core) { J.toast({ kind: 'info', title: 'Folder picker requires desktop app', body: 'Type a folder path directly in the field.' }); return; }
  try {
    const picked = await core.invoke('pick_folder');
    if (picked) {
      const vals = J.dlgVals();
      vals.folder = String(picked);
      vals.project = '';
      J.dialog('agent', { ...spawnData, ...vals, _nofocus: 1 });
    }
  } catch { /* user cancelled */ }
};
J.act['harness-install'] = async (el) => {
  try {
    await request('harness.install', { name: el.dataset.name });
    const row = (spawn.rows || []).find((r) => r.k === el.dataset.name);
    if (row) row.installing = true;
    reopen();
  } catch (error) {
    J.toast({ kind: 'warn', title: 'Install failed', body: error?.message || String(error) });
  }
};
