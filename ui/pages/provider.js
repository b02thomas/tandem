import { J } from '../core.js';
import { request } from '../brain.js';

const { esc } = J;
let provider, tab, skills, error, filter = 'All', sort = 'Featured';
let generation = 0;
const tabs = ['Skills', 'Tools', 'Accounts', 'Approval-Cards'];
const SOCIAL_TOOLS = {
  linkedin: {
    read: [],
    write: ['LINKEDIN_CREATE_LINKED_IN_POST', 'LINKEDIN_CREATE_ARTICLE_OR_URL_SHARE'],
  },
  x: {
    read: [],
    write: ['TWITTER_CREATION_OF_A_POST'],
  },
  vercel: {
    read: ['VERCEL_GET_PROJECTS'],
    write: ['VERCEL_ADD_ENVIRONMENT_VARIABLE', 'VERCEL_ADD_PROJECT_DOMAIN', 'VERCEL_CANCEL_DEPLOYMENT'],
  },
};
const providerTools = (id, loaded) => {
  if (['gmail', 'outlook'].includes(id)) return loaded;
  return SOCIAL_TOOLS[id] || null;
};
const packs = id => Object.entries(skills?.catalog || {}).filter(([, spec]) => spec.app === id);
const count = id => packs(id).filter(([key]) => skills.installed.includes(key)).length;
const refresh = () => { if (J.S.page === 'apps') J.refresh(); };

export async function loadSkills() {
  const turn = ++generation;
  error = '';
  try {
    const data = await request('workspace.skill_list');
    if (turn === generation) skills = data;
  } catch {
    if (turn === generation) error = 'Could not load local skills.';
  }
  refresh();
}
export function enterDirectory() {
  provider = null;
  filter = 'All';
  loadSkills();
}
J.act['provider-filter'] = el => { filter = el.dataset.value; refresh(); };
J.act['provider-sort'] = () => { sort = sort === 'Featured' ? 'Name' : sort === 'Name' ? 'Installed skills' : 'Featured'; refresh(); };
J.act['provider-open'] = el => { provider = el.dataset.app; tab = 'Skills'; refresh(); };
J.act['provider-back'] = () => { provider = null; refresh(); };
J.act['provider-tab'] = el => { tab = el.dataset.tab; refresh(); };
J.act['provider-retry'] = loadSkills;
J.act['provider-change'] = el => {
  const id = el.dataset.skill;
  const install = !skills.installed.includes(id);
  const action = install ? 'Install' : 'Uninstall';
  const spec = skills.catalog[id];
  J.confirm({
    title: action + ' ' + spec.name + '?',
    body: install ? 'Adds instructions to this workspace for all agents. Mail permissions stay unchanged.' : 'Remove these instructions from this workspace for all agents.',
    tool: 'Skills/' + id + '/SKILL.md', ok_label: action,
    ok: async () => {
      ++generation;
      try {
        skills = await request('workspace.skill_change', { id, install });
        error = '';
      } catch (e) {
        J.toast({ kind: 'warn', title: 'Skill unchanged', body: e.message });
        await loadSkills();
      }
      refresh();
    },
  });
};

function detail(id, account) {
  const label = J.APPS[id]?.name || id;
  const back = '<button class="btn sm" data-act="provider-back">← Connected Apps</button>';
  const items = packs(id);
  const pending = J.cards.filter(c => c.src === id && c.status === 'open');
  let body;
  if (tab === 'Accounts') body = account(id);
  else if (tab === 'Approval-Cards') body = pending.map(c =>
    `<button class="card row" data-act="provider-card" data-card="${esc(c.id)}">${J.tile(id,24)}<span class="sp">${esc(c.title)}</span>Review →</button>`
  ).join('') || '<p>No pending approvals.</p>';
  else if (error) body = `${error} <button class="btn" data-act="provider-retry">Retry</button>`;
  else if (!skills) body = 'Loading skills…';
  else if (tab === 'Tools') {
    const toolset = providerTools(id, skills);
    body = toolset
      ? `<div class="grid providers">${['read', 'write'].map(kind =>
          `<div class="appc"><b>${kind === 'read' ? 'Read' : 'Requires approval'} · ${toolset[kind].length}</b>
          ${toolset[kind].length ? toolset[kind].map(tool => `<code>${esc(tool)}</code>`).join('') : '<span class="tiny muted">None</span>'}</div>`).join('')}</div>`
      : '<p>No tool catalog for this provider.</p>';
  }
  else body = items.length ? `<p class="small sub">Workspace skills are available to all agents. Each mail change needs approval.</p>
    <div class="grid providers">${items.map(([key, spec]) => {
      const installed = skills.installed.includes(key);
      const custom = skills.protected.includes(key);
      return `<section class="appc"><div class="row"><b class="sp">${esc(spec.name)}</b>${installed ? '<span class="pill g">Installed</span>' : ''}</div>
        <div class="small sub">${esc(spec.description)}</div>
        <div class="row skill-footer"><span class="tiny sp">${custom ? 'Local file protected' : esc(label)}</span>
        ${custom ? '' : `<button class="btn sm ${installed ? '' : 'p'}" data-act="provider-change" data-skill="${esc(key)}">${installed ? 'Uninstall' : 'Install'}</button>`}</div></section>`;
    }).join('')}</div>` : '<p>No bundled skills for this app yet.</p>';
  return `<div class="col" style="gap:16px"><div class="row">${back}${J.tile(id,32)}<b>${esc(label)}</b></div>
    <div class="tabs" style="flex-wrap:wrap">${tabs.map(t => `<button class="${tab === t ? 'on' : ''}" data-act="provider-tab" data-tab="${t}">${t}</button>`).join('')}</div>${body}</div>`;
}
J.act['provider-card'] = el => J.go('ready', { card: el.dataset.card });

export function directory(header, account, connect) {
  const connected = J.conn;
  const ids = [...new Set([...Object.keys(connected), 'outlook', 'gmail', 'gcal', 'slack', 'whatsapp', 'linkedin', 'x', 'vercel'])];
  if (provider && ids.includes(provider)) return detail(provider, id => connected[id] ? `<div class="appc">${account(id)}</div>` : connectButton(id));
  const options = ['All', 'Connected', ...new Set(ids.map(id => J.APPS[id]?.cat).filter(Boolean))];
  if (!options.includes(filter)) filter = 'All';
  if (sort === 'Name') ids.sort((a,b) => (J.APPS[a]?.name || a).localeCompare(J.APPS[b]?.name || b));
  if (sort === 'Installed skills') ids.sort((a,b) => count(b) - count(a));
  const cards = ids.filter(id => filter === 'All' || (filter === 'Connected' ? connected[id] : J.APPS[id]?.cat === filter)).map(id => {
    const app = J.APPS[id];
    const card = connected[id] ? account(id) : `<div class="row">${J.tile(id,38)}<b class="sp">${esc(app.name)}</b>${connectButton(id)}</div><span class="small sub">${esc(app.cat)}</span>`;
    return `<div class="appc" data-provider="${esc(id)}">${card}<div class="row skill-footer"><span class="small sp">Skills ${skills ? count(id) + '/' + packs(id).length : '…'}</span>
      <button class="btn sm" data-act="provider-open" data-app="${esc(id)}">Skills &amp; tools</button></div></div>`;
  });
  return `${header}<div class="row provider-filters">${options.map(o => `<button class="btn sm ${filter === o ? 'p' : ''}" data-act="provider-filter" data-value="${esc(o)}">${esc(o)}</button>`).join('')}
    <button class="btn sm" data-act="provider-sort" title="Change sort order">Sort · ${sort}</button></div>
    <div class="grid providers">${cards.join('')}${connect}</div>`;
}
function connectButton(id) {
  return `<button class="btn sm" data-act="provider-connect" data-app="${esc(id)}">Connect</button>`;
}
J.act['provider-connect'] = el => J.dialog('connect', { pick: el.dataset.app });
