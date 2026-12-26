// Settings: saved preferences (CONTRACTS settings.*, §11 hotkeys), Remote & Tailscale (Phase 5), and Web-Client Settings.
import { J } from '../core.js';
import { request, setSettings, setting } from '../brain.js';
import { checkPermissions, permissionRows } from './permissions.js';
import { calName, shownCalendars } from './calendar-data.js';
import { formatHotkey, normalizeHotkeys, sameChord, swapTalkTypeHotkeys } from '../preferences.js';

const { ic, esc } = J;

const TALK_PRESETS = [['control,option', '⌃⌥'], ['option,command', '⌥⌘'], ['control,shift', '⌃⇧']];
import { qrSvg } from '../qr.js';
const TYPE_PRESETS = [['option,shift', '⌥⇧'], ['option,command', '⌥⌘'], ['control,option', '⌃⌥'], ['control,shift', '⌃⇧']];
const AREA_PRESETS = [['control,command', '⌃⌘ + Drag'], ['control,option', '⌃⌥ + Drag'], ['option,shift', '⌥⇧ + Drag']];
const WS_PRESETS = [['Control+Alt+KeyJ', '⌃⌥J'], ['Control+Alt+KeyT', '⌃⌥T'], ['Alt+Command+KeyJ', '⌥⌘J']];

J.dlg('__keys', { page: 'settings', title: 'Keyboard shortcuts', sub: 'Global shortcuts work even when the workspace is closed.', tool: '', ok_label: 'Close', fields: () => [{ type: 'html', html: () => {
  const hk = normalizeHotkeys(J.S.hotkeys);
  return `<table class="tbl">${[[`${formatHotkey(hk.talk)} (hold)`, 'Talk to Tandem'], [formatHotkey(hk.type), 'Type to Tandem'], [formatHotkey(hk.area, { drag: true }), 'Ask about a screen area'], [formatHotkey(hk.workspace), 'Open / hide workspace'], ['⌘K', 'Search, jump or run a command'], ['⌘/', 'This list'], ['⇧⌘P', 'Pause / resume all agents'], ['H', 'Hop field on the open event'], ['Esc', 'Close dialog or drawer']].map(([k, d]) => `<tr><td style="width:140px"><span class="kbd">${esc(k)}</span></td><td>${esc(d)}</td></tr>`).join('')}</table>`;
} }], ok() {} });

/* =================== SETTINGS =================== */
const ST = { tab: 'lang', remote: null, remoteErr: '', remoteBusy: false, voiceCat: null, voiceLoading: false, voiceProvider: 'gemini', voiceFilter: '', audit: null, backupInfo: null };
async function loadSafetyData(force = false) {
  if (!ST.audit || force) {
    request('workspace.audit', { limit: 40 }).then((res) => {
      ST.audit = res || { count: 0, entries: [] };
      if (J.S.page === 'settings' && ST.tab === 'safety') J.refresh();
    }).catch(() => { ST.audit = { count: 0, entries: [] }; });
  }
  checkPermissions();
}
// The orb's look (sphere.js options): setting, title, explanation, choices.
const ORB_LOOK = [
  ['orbDensity', 'Points', 'How many dots the orb is made of', [['low', 'Few'], ['normal', 'Normal'], ['high', 'Many']]],
  ['orbTempo', 'Tempo', 'How fast it turns and the light moves', [['calm', 'Calm'], ['normal', 'Normal'], ['lively', 'Lively']]],
  ['orbGlow', 'Brightness', 'How strong the light is', [['soft', 'Soft'], ['normal', 'Normal'], ['strong', 'Strong']]],
  ['orbMotion', 'Motion', 'System follows the reduced motion setting of your computer', [['system', 'System'], ['reduced', 'Reduced']]],
];
// The preview goes through what the orb does in real use.
const ORB_SHOW = ['idle', 'listen', 'think', 'talk'];
const orbPreview = () => {
  const cv = document.getElementById('orb-preview');
  if (cv && !cv.dataset.live) { cv.dataset.live = '1'; requestAnimationFrame(J.globe(cv, () => ORB_SHOW[Math.floor(performance.now() / 2600) % ORB_SHOW.length])); }
};
const TABS = () => [
  ['lang', J.t('Sprache', 'Language'), 'globe'],
  ['appearance', J.t('Darstellung', 'Appearance'), 'palette'],
  ['chat', J.t('Chat & Agenten', 'Chat and agents'), 'chat'],
  ['notifications', J.t('Benachrichtigungen', 'Notifications'), 'bell'],
  ['voice', J.t('Stimme', 'Voice'), 'mic'],
  ['models', J.t('Modelle & Anmeldung', 'Models & sign-ins'), 'bot'],
  ['safety', J.t('Sicherheit', 'Safety'), 'shield'],
  ['profile', J.t('Profil', 'Profile'), 'user'],
  ['sources', J.t('Posteingang', 'Inbox sources'), 'inbox'],
  ['calendar', J.t('Kalender', 'Calendar'), 'calendar'],
  ['orb', J.t('Orb & Kürzel', 'Orb & shortcuts'), 'sparkles'],
  ['tools', J.t('Agenten-Tools', 'Agent tools'), 'grid'],
  ['devices', J.t('Fernzugriff', 'Remote & Tailscale'), 'activity'],
];
const pickCards = (act, cur, label, items) => `<div class="pick" role="radiogroup" aria-label="${esc(label)}">${items.map(([k, h, s, extra]) => `<button type="button" role="radio" aria-checked="${k === cur}" data-act="${act}" data-v="${esc(k)}">${extra || ''}<b>${h}</b>${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>`;
const setSec = (h, p, body = '') => `<section class="set-sec"><h2>${h}</h2><p class="hint">${p}</p>${body}</section>`;
async function loadVoiceCatalog(force = false) {
  if (ST.voiceLoading || (ST.voiceCat && !force)) return;
  ST.voiceLoading = true;
  try {
    ST.voiceCat = await request('voice.catalog', {});
    const provs = ST.voiceCat?.providers || [];
    const savedTts = ST.voiceCat?.config?.tts;
    const savedObj = provs.find((p) => p.id === savedTts);
    const readyObj = provs.find((p) => p.hasKey && !p.local) || provs[0];
    if (savedObj?.hasKey) ST.voiceProvider = savedObj.id;
    else if (readyObj) ST.voiceProvider = readyObj.id;
  } catch {
    ST.voiceCat = { providers: [], config: {}, beats: { de: [], en: [] } };
  } finally {
    ST.voiceLoading = false;
    if (J.S.page === 'settings' && ST.tab === 'voice') J.refresh();
  }
}
function voiceTabHtml() {
  if (!ST.voiceCat) {
    loadVoiceCatalog();
    return '<div class="small sub">Lade Stimmen-Katalog…</div>';
  }
  const cat = ST.voiceCat;
  const cfg = cat.config || {};
  const providers = Array.isArray(cat.providers) ? cat.providers : [];
  const activeProv = providers.find((p) => p.id === ST.voiceProvider) || providers[0];
  const q = (ST.voiceFilter || '').trim().toLowerCase();
  const voices = (activeProv?.voices || []).filter((v) => !q || `${v.name} ${v.style} ${v.lang || ''}`.toLowerCase().includes(q));
  const beats = (cfg.speechLang || 'de-DE').toLowerCase().startsWith('en') ? (cat.beats?.en || []) : (cat.beats?.de || []);
  const wm = cat.wakeMic || {};
  const btNote = wm.bluetoothFallback
    ? `<div class="card" data-wake-bt="active" style="margin-bottom:14px;border-color:rgba(245,158,11,.45)"><div class="row" style="gap:10px"><span class="pill a">Bluetooth-Hinweis</span><div class="sp small"><b>Weckwort nutzt das eingebaute Mikrofon${wm.autoName ? ` (${esc(wm.autoName)})` : ''}</b><div class="sub" style="margin-top:2px">Standard-Eingang ist „${esc(wm.defaultName || 'Bluetooth')}“. So bleiben deine Bluetooth-Kopfhörer in voller Klangqualität statt im Telefon-Modus.</div></div></div></div>`
    : `<div class="setrow" data-wake-bt="info"><div class="sr-t"><b>Weckwort bei Bluetooth</b><span>Sind Bluetooth-Kopfhörer als Standard-Mikrofon gewählt, lauscht das Weckwort automatisch über das eingebaute Mac-Mikrofon, damit der Klang nicht abfällt.</span></div><span class="pill">Automatisch</span></div>`;
  return `
    <div class="card" style="margin-bottom:14px">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <div class="sp">
          <b>Voice Studio · Stimmen &amp; Füllwörter</b>
          <div class="small sub" style="margin-top:3px">Wähle deinen TTS-Provider, höre Stimmen direkt probe und aktiviere natürliche deutsche Füllwörter (Beats) für Werkzeug-Pausen.</div>
        </div>
        <div class="seg sm">
          <button class="${cfg.voiceMode !== 'live' ? 'on' : ''}" data-act="voice-cfg" data-k="voiceMode" data-v="classic">Classic (STT+TTS)</button>
          <button class="${cfg.voiceMode === 'live' ? 'on' : ''}" data-act="voice-cfg" data-k="voiceMode" data-v="live">Gemini Live</button>
        </div>
      </div>
    </div>
    ${btNote}
    ${setRow('Antworten vorlesen (TTS)', 'Spricht Antworten automatisch in deiner gewählten Stimme aus', tog(cfg.replies === 'voice', 'voice-replies'))}
    ${setRow('Sprach-Sperre', 'Hält Sprache und Füllwörter stabil auf Deutsch oder Englisch', `<div class="seg sm">${[['de-DE', 'Deutsch'], ['en-US', 'English'], ['auto', 'Auto']].map(([v, l]) => `<button class="${(cfg.speechLang || 'de-DE') === v ? 'on' : ''}" data-act="voice-cfg" data-k="speechLang" data-v="${v}">${l}</button>`).join('')}</div>`)}
    ${setRow('Sprechtempo', `Aktuell ${Number(cfg.speechSpeed || 1).toFixed(2)}×`, `<div class="seg sm">${[['0.85', '0.85×'], ['1', '1.0×'], ['1.15', '1.15×'], ['1.3', '1.3×']].map(([v, l]) => `<button class="${Math.abs(Number(cfg.speechSpeed || 1) - Number(v)) < 0.06 ? 'on' : ''}" data-act="voice-speed" data-v="${v}">${l}</button>`).join('')}</div>`)}
    ${setRow('Natürliche Füllwörter (Beats)', `Überbrückt Wartezeit bei Tools: ${esc(beats.slice(0, 4).join(' · '))}`, tog(cfg.beatsEnabled !== false, 'voice-beats'))}
    ${setRow('Ins-Wort-Fallen (Barge-In)', 'Wie schnell Tandem stoppt, wenn du losredest', `<div class="seg sm">${[['low', 'Niedrig'], ['normal', 'Normal'], ['high', 'Sensibel']].map(([v, l]) => `<button class="${(cfg.bargeInSensitivity || 'normal') === v ? 'on' : ''}" data-act="voice-cfg" data-k="bargeInSensitivity" data-v="${v}">${l}</button>`).join('')}</div>`)}
    <div class="lbl" style="margin:18px 0 8px">Stimmen-Provider (${providers.reduce((n, p) => n + (p.voices?.length || 0), 0)} Stimmen verfügbar)</div>
    <div class="sw" style="margin-bottom:12px">
      ${providers.map((p) => `<button class="${ST.voiceProvider === p.id ? 'on' : ''}" data-act="voice-prov" data-v="${esc(p.id)}">${esc(p.name)} <span class="tiny muted">${p.voices?.length || 0}</span>${p.local ? ' <span class="pill g">Lokal</span>' : p.hasKey ? ' <span class="pill g">Bereit</span>' : ' <span class="pill">Key</span>'}</button>`).join('')}
    </div>
    ${activeProv ? `
      <div class="row" style="margin-bottom:10px;gap:8px">
        <input class="inp sp" style="height:32px" placeholder="Stimmen filtern (z. B. Warm, Calm, Anna, Sulafat)…" value="${esc(ST.voiceFilter)}" data-in="voice-filter">
        ${activeProv.customId ? `<input class="inp" style="height:32px;width:220px" placeholder="Eigene Voice-ID / Clone-ID" value="${esc(cfg.customVoiceId || '')}" data-in="voice-custom">` : ''}
      </div>
      <div class="grid g2" style="gap:8px">
        ${voices.map((v) => {
          const isSelected = cfg.tts === activeProv.id && cfg.voice === v.id;
          return `<div class="card" style="padding:10px 12px;display:flex;align-items:center;gap:10px;${isSelected ? 'box-shadow:0 0 0 1.5px var(--accent)' : ''}">
            <div class="sp" style="min-width:0"><b style="font-size:12.5px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.name)}</b><span class="tiny muted">${esc(v.style || '')}</span></div>
            <button class="btn xs" data-act="voice-preview" data-p="${esc(activeProv.id)}" data-v="${esc(v.id)}">${ic('play', 10)}Hören</button>
            <button class="btn xs ${isSelected ? 'p' : ''}" data-act="voice-pick" data-p="${esc(activeProv.id)}" data-v="${esc(v.id)}">${isSelected ? 'Aktiv' : 'Wählen'}</button>
          </div>`;
        }).join('')}
      </div>
    ` : ''}`;
}
async function loadRemote(force = false) {
  if (ST.remoteBusy || (ST.remote && !force)) return;
  ST.remoteBusy = true;
  try {
    ST.remote = await request('remote.status');
    ST.remoteErr = '';
  } catch (e) {
    ST.remoteErr = e?.message || 'Remote status unavailable';
  } finally {
    ST.remoteBusy = false;
    if (J.S.page === 'settings' && ST.tab === 'devices') J.refresh();
  }
}
function remoteTabHtml() {
  if (J.isRemote) {
    const host = J.remoteHost || window.location.host;
    return `<div class="card" style="margin-bottom:14px"><div class="row"><span class="dot g"></span><b class="sp">Verbunden mit ${esc(host)}</b><span class="pill g">Tailnet HTTPS</span></div><div class="small sub" style="margin-top:6px;line-height:1.5">Diese Einstellungen gelten nur für diesen Browser. Tailscale-Schalter, LaunchAgent und Gerätecodes verwaltest du in der Desktop-App auf dem Host.</div></div>
      ${setRow('Sprach-Auslöser', 'Kein Always-Listening – Mikrofon startet nur nach bewusstem Klick', '<span class="pill">Tap-to-Talk</span>')}
      ${setRow('Nur privates Tailnet', 'Sitzung läuft über ein sicheres HttpOnly-Cookie', '<span class="pill g">active</span>')}
      <div style="margin-top:16px"><button class="btn sm" data-act="remote-logout">Browser-Sitzung abmelden</button></div>`;
  }
  const r = ST.remote;
  if (!r) {
    loadRemote();
    return `<div class="small sub">Prüfe Tailscale-Status…</div>`;
  }
  const ts = r.tailscale || {};
  const tsBadge = ts.running ? '<span class="pill g">Tailnet aktiv</span>' : ts.installed ? '<span class="pill y">Tailscale gestoppt</span>' : '<span class="pill">Nicht installiert</span>';
  const devs = (r.devices || []).filter((d) => !d.revoked);
  const canPairQr = Boolean(r.url && r.url.startsWith('https://') && r.url.includes('.ts.net') && r.pairingCode);
  let pairQrMarkup = '';
  if (canPairQr) {
    try {
      const pairUri = `tandem://pair?host=${encodeURIComponent(r.url)}&code=${encodeURIComponent(r.pairingCode)}`;
      pairQrMarkup = qrSvg(pairUri, 136);
    } catch { pairQrMarkup = ''; }
  }
  return `${ST.remoteErr ? `<div class="card" style="margin-bottom:12px;border-color:var(--red)"><div class="small" style="color:var(--red)">${esc(ST.remoteErr)}</div></div>` : ''}
    <div class="card" style="margin-bottom:14px"><div class="row" style="gap:14px"><div class="sp"><div class="row" style="gap:8px"><b>Tailscale-Fernzugriff</b>${r.serveActive ? '<span class="pill a">HTTPS aktiv</span>' : tsBadge}</div><div class="small sub" style="margin-top:4px;line-height:1.5">${r.serveActive ? 'Dieser Mac ist über <code>tailscale serve</code> im privaten Tailnet erreichbar. Kein öffentlicher Port, kein Funnel.' : 'Aktiviert <code>tailscale serve</code> ausschließlich in deinem privaten Tailnet – ideal für Handy-Sprachsteuerung unterwegs.'}</div></div>${tog(r.serveActive, 'remote-toggle', ST.remoteBusy ? 'disabled' : '')}</div></div>
    ${pairQrMarkup ? `<div class="card" style="margin-bottom:14px"><div class="row" style="gap:18px;align-items:center;flex-wrap:wrap"><div style="background:#fff;padding:8px;border-radius:12px;line-height:0;box-shadow:0 8px 24px rgba(0,0,0,.28);flex:none">${pairQrMarkup}</div><div class="sp" style="min-width:210px"><div class="row" style="gap:8px;margin-bottom:6px"><b>iPhone App koppeln</b><span class="pill a">Tailnet only</span></div><div class="small sub" style="line-height:1.5;margin-bottom:10px">Öffne die <b>Tandem iOS App</b> auf deinem iPhone und scanne diesen QR-Code. Die Verbindung bleibt komplett privat über dein Tailscale-Netz.</div><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn xs a" data-act="remote-copy-pair">iOS Link kopieren</button><button class="btn xs" data-act="remote-rotate">Neuer QR-Code</button></div></div></div></div>` : ''}
    <div class="grid g2" style="margin-bottom:16px">
      <div class="card"><div class="row" style="margin-bottom:8px"><b class="sp">Privater Weblink</b><span class="pill">MagicDNS</span></div>
        <div class="row" style="gap:8px;padding:7px 9px;border-radius:8px;background:var(--bg);box-shadow:0 0 0 1px var(--line)"><code class="mono sp" style="font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.url || 'http://127.0.0.1:' + r.port)}</code><button class="btn xs" data-act="remote-copy">Kopieren</button></div>
        <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><span class="small muted">Gerätecode:</span><code class="mono" style="font-size:11.5px">${esc(r.pairingCode || '—')}</code><button class="btn xs" data-act="remote-rotate">Neu</button>${r.url && r.pairingCode ? '<button class="btn xs a" data-act="remote-copy-pair">iOS Link</button>' : ''}</div>
      </div>
      <div class="card"><div class="row" style="margin-bottom:8px"><b class="sp">System-Check</b>${tsBadge}</div>
        <div class="col small sub" style="gap:5px;line-height:1.45">
          <span>${ts.running ? '✓' : '○'} ${esc(ts.hostname || 'Dieser Mac')}${ts.ip ? ' · ' + esc(ts.ip) : ''}</span>
          <span>✓ Workspace: <code>${esc(r.serviceHome || '~/Tandem-Server')}</code></span>
          <span>${r.serveActive ? '✓' : '○'} Loopback 127.0.0.1:${esc(String(r.port || 18765))} → Tailscale Serve</span>
        </div>
      </div>
    </div>
    ${setRow('Beim Anmelden automatisch starten', 'Schreibt den macOS LaunchAgent (<code>com.tandem.companion.plist</code>)', tog(r.autostart, 'remote-autostart'))}
    ${setRow('Im Netzbetrieb wach bleiben (caffeinate)', 'Verhindert Ruhezustand auf MacBook / Mac Mini, solange Netzstrom anliegt', tog(r.caffeinate, 'remote-caffeinate'))}
    ${setRow('Live-Host-Screen erlauben (Watch-Only Standard)', 'Human Takeover nur bei entsperrtem Host über privates Tailnet', tog(r.screenStream, 'remote-screen'))}
    ${setRow('Nur privates Tailnet (kein Funnel)', 'Öffentlicher Internetzugang bleibt hart gesperrt', '<span class="pill g">always on</span>')}
    <div class="lbl" style="margin:18px 0 8px">Gekoppelte Geräte</div>
    ${devs.length ? devs.map((d) => `<div class="acct" style="margin-bottom:6px"><span class="dot g"></span><b class="sp">${esc(d.label || 'Browser')}</b><span class="tiny muted">${esc(d.userAgent ? d.userAgent.slice(0, 36) : 'Tailnet')}</span><button class="btn xs" data-act="remote-revoke" data-id="${esc(d.id)}">Widerrufen</button></div>`).join('') : '<div class="small muted">Noch keine Browser gekoppelt. Link auf dem Handy öffnen und Gerätecode einmalig eingeben.</div>'}`;
}
const setRow = (t, s, ctl) => `<div class="setrow"><div class="sr-t"><b>${t}</b><span>${s}</span></div>${ctl}</div>`;
const tog = (on, act, extra = '') => `<button class="tog ${on ? 'on' : ''}" data-act="${act}" ${extra}></button>`;
let LIVE_TOOLS = null;
let LIVE_TOOLS_LOADING = false;
function loadLiveTools(force = false) {
  if (LIVE_TOOLS_LOADING || (LIVE_TOOLS && !force)) return;
  LIVE_TOOLS_LOADING = true;
  request('workspace.tools', {}).then((res) => {
    LIVE_TOOLS = Array.isArray(res?.tools) ? res.tools : [];
    LIVE_TOOLS_LOADING = false;
    if (J.S.page === 'settings' && ST.tab === 'tools') J.refresh();
  }).catch(() => {
    LIVE_TOOLS = [];
    LIVE_TOOLS_LOADING = false;
    if (J.S.page === 'settings' && ST.tab === 'tools') J.refresh();
  });
}
let briefingStyle = null; // loaded when the tab opens
const loadBriefingStyle = () => request('briefing.get', {}).then(({ config }) => { briefingStyle = config.style; if (J.S.page === 'settings' && ST.tab === 'chat') J.refresh(); }).catch(() => { briefingStyle = ''; });
J.act['set-briefing'] = async (el) => {
  try { briefingStyle = (await request('briefing.configure', { style: el.dataset.v })).style; }
  catch (e) { J.toast({ kind: 'warn', title: J.t('Nicht gespeichert', 'Not saved'), body: e?.message || '' }); }
  J.refresh();
};
function settingsBody() {
  const S = J.S;
  if (ST.tab === 'lang') {
    const lang = J.lang();
    const replyLang = J.replyLang();
    return setSec(
      J.t('Sprache der App', 'App language'),
      J.t('Gilt sofort für Menüs, Knöpfe, Daten und Beträge.', 'Applies right away to menus, buttons, dates and amounts.'),
      pickCards('set-lang', lang, J.t('Sprache der App', 'App language'), [
        ['de', 'Deutsch', '22.12.2026, 1.250,00 €'],
        ['en', 'English', '22/12/2026, €1,250.00'],
      ]),
    ) + setSec(
      J.t('Sprache der Antworten', 'Reply language'),
      J.t('In welcher Sprache Tandem und deine Agenten schreiben und sprechen.', 'The language Tandem and your agents write and speak.'),
      pickCards('set-reply-lang', replyLang, J.t('Sprache der Antworten', 'Reply language'), [
        ['auto', J.t('Wie meine Nachricht', 'Same as my message'), J.t('Fragst du englisch, antwortet Tandem englisch', 'Ask in German and Tandem replies in German')],
        ['de', J.t('Immer Deutsch', 'Always German'), ''],
        ['en', J.t('Immer Englisch', 'Always English'), ''],
      ]),
    ) + setSec(
      J.t('Was im Original bleibt', 'What stays in the original'),
      J.t('Mails, Chats, Dateien und Zeitungsmeldungen werden nie automatisch übersetzt.', 'Mail, chats, files and news stories are never translated automatically.'),
    );
  }
  if (ST.tab === 'models' && J.modelsTab) return J.modelsTab();
  if (ST.tab === 'voice') return voiceTabHtml();
  if (ST.tab === 'profile') {
    const prof = J.profile || {};
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    const sbLabel = prof.secondBrainRoot ? `${esc(prof.secondBrainRoot)} · Second Brain` : J.t('Noch nicht eingerichtet', 'Not configured yet · complete onboarding or choose a folder');
    const lang = J.lang();
    return `<div class="row" style="gap:16px;margin-bottom:16px"><span class="av on" style="width:64px;height:64px;font-size:22px;border-radius:18px">${esc(prof.initials || 'TA')}</span><div><b style="font-size:16px">${esc(prof.name || 'Tandem')}</b><div class="small muted">Mac · ${esc(tz)}</div></div></div>
    ${setRow(J.t('Second-Brain-Ordner', 'Second Brain folder'), sbLabel, `<button class="btn sm" data-go="projects">${J.t('Projekte öffnen', 'Open Projects')}</button>`)}${setRow(J.t('Sprache', 'Language'), J.t('Oberfläche und Antworten', 'UI language and replies'), `<div class="seg sm"><button class="${lang === 'de' ? 'on' : ''}" data-act="set-lang" data-v="de">Deutsch</button><button class="${lang === 'en' ? 'on' : ''}" data-act="set-lang" data-v="en">English</button></div>`)}${setRow(J.t('Hauptmodell', 'Main model'), J.t('Anmeldungen, API-Keys und lokale Modelle unter Modelle & Anmeldung', 'Sign-ins, API keys and local models are under Models & sign-ins'), `<button class="btn sm" data-act="set-tab" data-v="models">${J.t('Öffnen', 'Open')}</button>`)}`;
  }
  if (ST.tab === 'appearance') return setSec(
    'Design',
    J.t('Gilt für alle Fenster.', 'Applies to all windows.'),
    pickCards('set-theme', S.theme, 'Design', [
      ['dark', J.t('Dunkel', 'Dark'), '', '<span class="th-p"><i></i><i></i><i></i></span>'],
      ['light', J.t('Hell', 'Light'), '', '<span class="th-p l"><i></i><i></i><i></i></span>'],
    ]),
  ) + setSec(
    J.t('Akzentfarbe', 'Accent colour'),
    J.t('Für Auswahl, Schalter und Fortschritt.', 'For selection, switches and progress.'),
    `<div class="sw">${[['blue', '#0070F3', J.t('Blau', 'Blue')], ['amber', '#F59E0B', J.t('Bernstein', 'Amber')], ['emerald', '#10B981', J.t('Grün', 'Green')], ['crimson', '#E11D48', J.t('Rot', 'Red')], ['violet', '#8B5CF6', J.t('Violett', 'Violet')], ['mono', '#A1A1AA', J.t('Grau', 'Mono')]].map(([k, c, l]) => `<button class="${S.accent === k ? 'on' : ''}" data-act="set-accent" data-v="${k}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>`,
  ) + setSec(
    J.t('E-Mail-Ansicht', 'Mail rendering'),
    J.t('Wie E-Mails im Posteingang dargestellt werden.', 'How emails are rendered in the Inbox.'),
    `<div class="mv-grid" role="radiogroup" aria-label="${esc(J.t('E-Mail-Ansicht', 'Mail rendering'))}">${[
      [
        'smart_adaptive',
        'Smart Adaptive',
        J.t('Empfohlen', 'Recommended'),
        'a',
        J.t('Auto-Reader & Briefbogen mit Kurzfassung — entfällt bei kurzen Mails.', 'Auto-Reader & Sheet with summary — hidden on short mails.'),
        `<div class="mv-prev mv-p-mix" aria-hidden="true">
          <div class="mv-p-dig"><i class="mv-p-dot v"></i><span class="mv-p-l w72"></span><span class="mv-p-pill">Auto</span></div>
          <div class="mv-p-body"><span class="mv-p-l w88"></span><span class="mv-p-l w64"></span><span class="mv-p-cta"></span></div>
        </div>`,
      ],
      [
        'adaptive',
        'Adaptive Reader',
        J.t('Ohne Summary', 'No summary'),
        '',
        J.t('Ruhiger Reader für Text & Briefbogen für Rich-HTML, ohne Kurzfassung.', 'Calm Reader for text & Sheet for rich HTML, without summary.'),
        `<div class="mv-prev mv-p-read" aria-hidden="true">
          <div class="mv-p-bar"><span class="mv-p-pill a">Auto</span><span class="mv-p-seg"><i></i><i></i></span></div>
          <div class="mv-p-body"><span class="mv-p-l w82"></span><span class="mv-p-l w92"></span><span class="mv-p-l w58"></span><span class="mv-p-cta"></span></div>
        </div>`,
      ],
      [
        'digest',
        'Smart Digest',
        J.t('Immer Digest', 'Always digest'),
        'v',
        J.t('Immer mit Kurzfassung, extrahierten Links & Schnellaktionen oben.', 'Always shows summary, extracted links & quick actions on top.'),
        `<div class="mv-prev mv-p-digonly" aria-hidden="true">
          <div class="mv-p-dig tall"><div class="mv-p-r"><i class="mv-p-dot v"></i><span class="mv-p-l w78"></span></div><div class="mv-p-r"><i class="mv-p-dot v"></i><span class="mv-p-l w60"></span></div><div class="mv-p-chips"><span></span><span></span></div></div>
          <div class="mv-p-body"><span class="mv-p-l w85"></span><span class="mv-p-l w52"></span></div>
        </div>`,
      ],
    ].map(([k, title, tag, tagTone, desc, prev]) => {
      const on = (S.mailView || 'smart_adaptive') === k;
      return `<button type="button" class="mv-card${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-act="set-mail-view" data-v="${k}">${prev}<div class="mv-title">${title}</div><span class="mv-desc">${desc}</span><div class="mv-foot"><span class="mv-tag${tagTone ? ' ' + tagTone : ''}">${tag}</span><span class="mv-radio" aria-hidden="true"></span></div></button>`;
    }).join('')}</div>`,
  ) + setSec(
    J.t('Zeilenabstand', 'Row spacing'),
    J.t('Kompakt zeigt mehr Zeilen auf einmal.', 'Compact shows more rows at once.'),
    `<div class="seg sm"><button class="${S.density !== 'compact' ? 'on' : ''}" data-act="set-density" data-v="comfortable">Normal</button><button class="${S.density === 'compact' ? 'on' : ''}" data-act="set-density" data-v="compact">${J.t('Kompakt', 'Compact')}</button></div>`,
  ) + `<div style="margin-top:20px">${setRow(J.t('Navigation anzeigen', 'Show navigation sidebar'), J.t('Über das Symbol oben links ein- oder ausklappbar', 'Collapse or expand via the top-left panel button'), tog(!S.sideOff, 'toggle-side'))}${setRow(J.t('Kontext-Leiste rechts', 'Context panel on the right'), J.t('Zeigt Seitenkontext und laufende Agenten', 'Shows page context and running agents'), tog(!S.rightOff, 'toggle-right'))}</div>`;
  if (ST.tab === 'sources') {
    const inboxApps = Object.keys(J.APPS).filter((id) => J.APPS[id].inbox);
    const blocked = Array.isArray(setting('blockedSenders')) ? setting('blockedSenders') : [];
    const blockedHtml = `<div style="margin-top:22px"><div class="lbl" style="margin-bottom:8px">${J.t('Blockierte Absender (Anti-Spam)', 'Blocked senders (Anti-Spam)')}</div>${blocked.length ? blocked.map((b) => {
      const addr = typeof b === 'string' ? b : (b.sender || '');
      const dom = typeof b === 'object' && b.scope === 'domain' ? J.t('Domain', 'Domain') : J.t('Absender', 'Sender');
      return `<div class="acct" style="margin-bottom:6px"><span class="dot r"></span><b class="sp">${esc(addr)}</b><span class="pill">${dom}</span><button class="btn xs" data-act="unmute-sender" data-sender="${esc(addr)}">${J.t('Entblocken', 'Unblock')}</button></div>`;
    }).join('') : `<div class="small muted">${J.t('Noch keine Absender blockiert. Du kannst Absender direkt in einer E-Mail oder per Chat stummschalten.', 'No senders blocked yet. Mute senders directly inside any email or via chat.')}</div>`}</div>`;
    return `<div class="small sub" style="margin-bottom:12px">Choose which apps and accounts feed the unified Inbox. An app can have several accounts; each message is labelled with its account.</div>${inboxApps.map((id) => { const c = J.conn[id]; return `<div class="srcblk">${setRow(`<span class="row" style="gap:10px">${J.tile(id, 24)}${J.APPS[id].name}</span>`, c ? `${J.acctLbl(c)} · ${c.accts.filter((x) => x.on).length} in Inbox` : 'Not connected', c ? tog(S.sources.includes(id), 'src-tog', `data-a="${id}"`) : `<button class="btn sm" data-go="apps" data-connect="${id}">Connect</button>`)}${c ? `<div class="accts ${S.sources.includes(id) ? '' : 'off'}">${c.accts.map((x, i) => `<div class="acct"><span class="dot ${x.on ? 'g' : ''}"></span><b>${esc(x.n)}</b><span class="tiny muted sp">${esc(x.d)}</span><span class="tiny muted">In Inbox</span>${tog(x.on, 'acct-tog', `data-a="${id}" data-i="${i}"`)}<button class="ib sm" data-act="acct-rm" data-a="${id}" data-i="${i}" title="Remove account">${ic('x', 13)}</button></div>`).join('')}<button class="btn xs ghost" data-dlg="account" data-app="${id}">${ic('plus', 11)}Add ${J.APPS[id].name} account</button></div>` : ''}</div>`; }).join('')}${blockedHtml}`;
  }
  if (ST.tab === 'calendar') { const hrs = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i); const sel = (k, list) => `<select class="inp" style="width:96px" data-in="cal-h" data-k="${k}">${list.map((h) => `<option value="${h}" ${S[k] === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
    return `<div class="lbl" style="margin-bottom:10px">Visible hours in Week view</div><div class="sw" style="margin-bottom:12px">${[['Work', 8, 19], ['Day', 7, 22], ['Early bird', 5, 21], ['Full day', 0, 24]].map(([l, a, b]) => `<button class="${S.calH0 === a && S.calH1 === b ? 'on' : ''}" data-act="cal-preset" data-a="${a}" data-b="${b}">${l}<span class="tiny muted">${String(a).padStart(2, '0')}–${String(b).padStart(2, '0')}</span></button>`).join('')}</div>
      ${setRow('Custom range', 'Events outside it stay in Agenda view', `<div class="row" style="gap:6px">${sel('calH0', hrs(0, 12))}<span class="muted">to</span>${sel('calH1', hrs(13, 24))}</div>`)}
      ${setRow('Working hours', 'Shaded outside; “Next free” and Tandem plan only inside them (Mon–Fri)', `<div class="row" style="gap:6px">${sel('workH0', hrs(5, 12))}<span class="muted">to</span>${sel('workH1', hrs(14, 23))}</div>`)}
      ${setRow('Default event length', 'Used by + Event and by Tandem when it proposes a slot', `<div class="seg sm">${[30, 45, 60, 90].map((m) => `<button class="${S.evLen === m ? 'on' : ''}" data-act="cal-len" data-v="${m}">${m} min</button>`).join('')}</div>`)}
      ${setRow(J.t('Kalender', 'Calendars'), shownCalendars().map((id) => esc(calName(id))).join(', '), '<button class="btn sm" data-go="apps">Manage in Connected Apps</button>')}`; }
  if (ST.tab === 'chat') {
    if (briefingStyle === null) loadBriefingStyle();
    const sample = [{ day: 'Today' }, { who: 'me', t: '09:14', text: '@Verein-Assistent answer Markus' }, { who: 'jarvis', t: '09:14', text: 'Handed off. Draft ready in Inbox.', steps: ['Read satzung.md'] }, { who: 'verein', t: '09:15', text: 'Entwurf erstellt, wartet auf Freigabe.' }];
    const styles = [['slack', 'Slack', 'Avatars, names, flat rows'], ['grok', 'Grok', 'Centered column, your messages as pills'], ['bubbles', 'Bubbles', 'Messenger bubbles, left and right'], ['compact', 'Compact', 'Dense log, tiny avatars']];
    // A <div role="radio"> rather than a <button>: the live preview renders msgHtml(), which itself contains a
    // <button> for folded steps — nesting one button in another closes the card in the HTML parser and hoists
    // the preview out of the grid. The preview is inert so its inner controls can never take focus or clicks.
    return setSec('Morning Briefing', J.t('Eine Karte am Morgen im Chat mit Tandem. Die Uhrzeit stellst du unter Automationen ein.', 'One card in the morning in the chat with Tandem. Set its time under Automations.'), pickCards('set-briefing', briefingStyle, 'Morning Briefing', [
      ['assessed', J.t('Mit Einordnung', 'With assessment'), J.t('Zahlen, dazu 2 bis 4 Sätze und bis zu drei erste Schritte. Dafür liest das Chat-Modell Termine, Aufgaben, Zusagen, wartende Karten, Training und Erholung sowie Absender und Betreff von Mails, nie deren Text.', 'Figures, plus 2 to 4 sentences and up to three first steps. For this the chat model reads events, tasks, commitments, waiting cards, training and recovery, and the sender and subject of mails, never their text.')],
      ['facts', J.t('Nur Fakten', 'Facts only'), J.t('Nur die Zahlen. Beim Zusammenstellen wird kein Modell gefragt. Im Gespräch kennt Tandem das Briefing trotzdem.', 'Only the figures. No model is asked to make it. When you talk to Tandem, it still knows the briefing.')],
    ])) + `<div class="lbl" style="margin:26px 0 10px">Chat style</div><div class="grid g2" role="radiogroup" aria-label="Chat style" style="margin-bottom:20px">${styles.map(([k, l, d]) => `<div class="style-card ${S.chat === k ? 'on' : ''}" role="radio" aria-checked="${S.chat === k}" tabindex="0" data-act="chat-style" data-v="${k}"><div class="chatprev" inert aria-hidden="true"><div class="msgs" data-chat="${k}">${sample.map(J.msgHtml).join('')}</div></div><div class="row"><b style="font-size:12.5px" class="sp">${l}</b>${S.chat === k ? ic('check', 14, 2.4) : ''}</div><span class="tiny muted">${d}</span></div>`).join('')}</div>
      <div class="lbl" style="margin-bottom:10px">Tandem avatar</div><div class="sw">${[['orb', 'Animated orb'], ['mono', 'Monogram'], ['bot', 'Robot glyph'], ['ring', 'Gradient ring']].map(([k, l]) => { const av = J.avatar(J.agents[0], 22, k); return `<button class="${S.jarvisAv === k ? 'on' : ''}" data-act="set-av" data-v="${k}" style="height:40px">${av}${l}</button>`; }).join('')}</div>`;
  }
  if (ST.tab === 'orb') {
    const hk = normalizeHotkeys(S.hotkeys);
    const summary = `${formatHotkey(hk.talk)} talk · ${formatHotkey(hk.type)} type · ${formatHotkey(hk.area, { drag: true })} area · ${formatHotkey(hk.workspace)} workspace`;
    const hkSel = (slot, cur, opts) => `<select class="inp" style="width:150px" data-in="set-hk" data-v="${slot}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    return `<div class="card" style="display:flex;gap:16px;align-items:center;margin-bottom:14px"><canvas id="orb-preview" style="width:72px;height:72px;flex-shrink:0" role="img" aria-label="Preview of the orb"></canvas><div class="sp"><b>The orb lives in two places</b><div class="small sub" style="margin-top:4px;line-height:1.5">Window open: docked in the ask bar (click to talk). Window closed: it flies out and follows your cursor; click for Talk · Look · Draw · Open workspace, double-click to reopen.</div></div><button class="btn a" data-act="close-win">Try it: close window</button></div>
    <div class="lbl" style="margin-bottom:10px">Orb color</div><div class="sw" style="margin-bottom:16px">${['amber', 'blue', 'emerald', 'mono'].map((k) => `<button class="${S.orbTheme === k ? 'on' : ''}" data-act="set-orb" data-v="${k}" style="height:44px">${J.orbSvg(28, k)}${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
    <div class="lbl" style="margin-bottom:10px">Orb style</div><div class="sw" style="margin-bottom:16px">${[['mond', 'Mondlicht'], ['aurora', 'Living Aurora']].map(([k, l]) => `<button class="${S.orbStyle === k ? 'on' : ''}" aria-pressed="${S.orbStyle === k}" data-act="set-orb-look" data-k="orbStyle" data-v="${k}" style="height:44px">${J.orbSvg(28, null, k)}${l}</button>`).join('')}</div>
    ${ORB_LOOK.map(([k, title, sub, opts]) => setRow(title, sub, `<div class="seg sm" role="group" aria-label="${title}">${opts.map(([v, l]) => `<button class="${S[k] === v ? 'on' : ''}" aria-pressed="${S[k] === v}" data-act="set-orb-look" data-k="${k}" data-v="${v}">${l}</button>`).join('')}</div>`)).join('')}
    ${setRow('Follow the cursor', 'When the window is closed, the orb trails your mouse', tog(S.orbFollow, 'set-follow'))}${setRow('Show orb in the window', 'Docked in the ask bar; turn off to show a plain mic', tog(S.orbShow, 'set-orbshow'))}${setRow('Active hotkeys', esc(summary), `<span class="kbd" data-hk-summary>${esc(formatHotkey(hk.workspace))}</span>`)}
    <div class="lbl" style="margin:18px 0 6px">Shortcuts · applied live</div>
    ${(() => {
      const talkIsOptCmd = sameChord(hk.talk, ['option', 'command']);
      const nextLabel = talkIsOptCmd ? '⌃⌥ Sprechen · ⌥⌘ Tippen' : '⌥⌘ Sprechen · ⌃⌥ Tippen';
      return setRow('Sprechen & Tippen tauschen', `Aktuell ${formatHotkey(hk.talk)} Sprechen · ${formatHotkey(hk.type)} Tippen`, `<button class="btn sm" data-act="hk-swap">${esc(nextLabel)}</button>`);
    })()}
    ${setRow('Talk (push-to-talk)', 'Hold to speak, release to send', hkSel('talk', hk.talk.join(','), TALK_PRESETS))}
    ${setRow('Type (Ask Bar)', 'Open the desktop ask bar anywhere', hkSel('type', hk.type.join(','), TYPE_PRESETS))}
    ${setRow('Area select', 'Hold and drag to ask about a screen region', hkSel('area', hk.area.join(','), AREA_PRESETS))}
    ${setRow('Workspace window', 'Show or hide the Tandem workspace', hkSel('workspace', hk.workspace, WS_PRESETS))}`;
  }
  if (ST.tab === 'notifications') {
    const np = S.notifPrefs;
    const ttl = Number(ST.updRetention || 3);
    const ttlCtrl = `<div class="seg">${[2, 3, 7].map((d) => `<button class="${ttl === d ? 'on' : ''}" data-act="set-upd-ttl" data-d="${d}">${J.t(`Nach ${d} Tagen`, `After ${d} days`)}</button>`).join('')}</div>`;
    return setSec(
      J.t('Gelesene Updates entfernen', 'Remove read updates'),
      J.t('Danach verschwinden ältere Newsletter, Berichte und Hinweise von selbst.', 'Older newsletters, reports and notices disappear automatically after this time.'),
      ttlCtrl,
    ) + setSec(
      J.t('Mitteilungen auf dem Mac', 'Notifications on the Mac'),
      J.t('Nur bei Dingen, die auf dich warten.', 'Only for things that are waiting for you.'),
      [
        ['priority', J.t('Wichtige Nachrichten', 'Priority messages'), J.t('Nur Nachrichten mit hoher Priorität', 'Only threads that score Priority')],
        ['renewal', J.t('Abo-Verlängerungen & Fristen', 'Renewals & due dates'), J.t('7 Tage vor einer Verlängerung', '7 days before a subscription renews')],
        ['guardrail', J.t('Schutzregeln (Erholung)', 'Recovery guardrails'), J.t('Wenn eine Schutzregel eine Anpassung vorschlägt', 'When a guardrail proposes a change')],
        ['subagent', J.t('Hintergrund-Agent fertig', 'Parallel Subagent finished'), J.t('Wenn ein längerer Lauf beendet ist', 'Background work done')],
        ['suggestion', J.t('Automations-Vorschläge', 'Automation suggestions'), J.t('Wenn ein neues Muster erkannt wurde', 'New pattern found overnight')],
        ['quiet', J.t('Nachts stumm (22:00 bis 07:00)', 'Mute at night (22:00 to 07:00)'), J.t('Alles wartet in den Mitteilungen', 'Everything waits in the notification center')],
      ].map(([k, title, sub]) => setRow(title, sub, tog(np[k] !== false, 'set-notif', `data-k="${k}"`))).join(''),
    ) + `<details class="ctxjson" style="margin-top:20px"><summary><span class="lbl">${J.t('Bewegungs-Vorschau', 'Motion preview')}</span>${ic('chevd', 13)}</summary><div style="padding:8px 12px 12px">${[['Toast banner', J.t('Gleitet rechts ein, blendet nach 5 s aus', 'Slides in from the right, auto-hides after 5 s'), 'demo-toast'], ['Approve & File', J.t('Label fliegt in den Zielordner', 'A label flies from the row to its destination in the sidebar'), 'demo-fly'], ['Approve & Send', J.t('Entwurf wechselt in Gesendet', 'Draft lifts, turns into a “Sent” line'), 'demo-send'], ['Event shift', J.t('Termin gleitet auf neuen Slot', 'Event slides to its new slot after approval'), 'demo-shift'], ['Orb pulse', J.t('Orb pulsiert bei Hinweis', 'The orb pulses when Tandem wants attention'), 'demo-pulse'], ['Parallel Subagent lane', J.t('Fortschrittsbalken läuft durch', 'Progress bar fills, turns green, toast on finish'), 'run-sub']].map(([n, d, a]) => `<div class="anim-row"><button class="btn xs" data-act="${a}">${ic('play', 10)}${J.t('Abspielen', 'Play')}</button><b style="width:170px">${n}</b><span class="sub sp">${d}</span></div>`).join('')}</div></details>`;
  }
  if (ST.tab === 'tools') {
    if (LIVE_TOOLS === null) { loadLiveTools(); }
    const tools = Array.isArray(LIVE_TOOLS) ? LIVE_TOOLS : [];
    if (LIVE_TOOLS === null) return '<div class="small sub">Loading live agent tools from Brain…</div>';
    const dlgByTool = {};
    Object.entries(J.DLG).filter(([k]) => !k.startsWith('__')).forEach(([k, d]) => {
      const base = String(d.tool || '').split('(')[0].trim();
      if (base) dlgByTool[base] = k;
    });
    const groups = {};
    tools.forEach((t) => { (groups[t.category || 'Workspace & Other'] = groups[t.category || 'Workspace & Other'] || []).push(t); });
    const reachCls = (r) => (r === 'terminal' ? 'r' : r === 'network' ? 'a' : 'g');
    return `<div class="small sub" style="margin-bottom:12px;line-height:1.5">Live catalog from the Brain ToolRegistry (Single Source of Truth). <b>${tools.length}</b> active agent tools.</div>${Object.entries(groups).map(([cat, arr]) => `<div class="lbl" style="margin:14px 0 4px">${esc(cat)} · ${arr.length}</div><table class="tbl">${arr.map((t) => { const dlg = dlgByTool[t.name]; return `<tr><td style="width:210px"><code class="mono" style="font-size:11px;color:var(--accent)">${esc(t.name)}</code></td><td class="small sub">${esc(t.description || '—')}</td><td style="width:160px;text-align:right"><span class="pill ${reachCls(t.reach)}">${esc(t.reach)}</span>${t.requiresApproval ? ' <span class="pill a">Approval</span>' : ''}${dlg ? ` <button class="btn xs" data-dlg="${esc(dlg)}">Open</button>` : ''}</td></tr>`; }).join('')}</table>`).join('')}`;
  }
  if (ST.tab === 'safety') {
    if (!ST.audit) loadSafetyData();
    const entries = Array.isArray(ST.audit?.entries) ? ST.audit.entries : [];
    return `${setRow('Approval before anything leaves the Mac', 'Sends, invites, payments, deletes. Cannot be turned off.', '<span class="pill g">always on</span>')}${setRow('Allow actions by default', 'New apps start read-only', tog(false, 'tog-only'))}${setRow('sources/ folders are read-only', 'Evidence can be cited, never changed', '<span class="pill g">always on</span>')}${setRow('Sandbox every agent', 'Strands Box: default-deny network, scoped folders, credential injection', '<span class="pill g">always on</span>')}${setRow('Hands-off apps', 'Tandem never reads or clicks in these (1Password, Keychain, Banking)', '<div class="chips"><span class="chip">1Password</span><span class="chip">Keychain</span><span class="chip">Passwords</span><span class="chip">Banking</span></div>')}${setRow('Redact secrets from memory', 'Passwords and card numbers are removed before facts are saved', '<span class="pill g">on</span>')}
    ${permissionRows()}
    <div class="lbl" style="margin:20px 0 8px">Backup &amp; Export</div>
    <div class="card" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
      <div class="sp">
        <b style="font-size:13px">1-Klick Workspace-Backup (ZIP)</b>
        <div class="small sub" style="margin-top:3px">Sichert <span class="mono">Memory/</span>, <span class="mono">Agents/</span>, <span class="mono">config/</span> und <span class="mono">tandem.db</span> nach <span class="mono">~/Tandem/Backups/</span>.</div>
        ${ST.backupInfo ? `<div class="tiny" style="margin-top:6px;color:var(--green)">Gespeichert: <span class="mono">${esc(ST.backupInfo.name)}</span> (${esc(ST.backupInfo.sizeLabel)}, ${ST.backupInfo.filesCount} Dateien)</div>` : ''}
      </div>
      <button class="btn sm p" data-act="safety-backup">Backup jetzt erstellen</button>
    </div>
    <div class="row" style="justify-content:space-between;margin:20px 0 8px"><span class="lbl">Audit-Log · Letzte Aktionen (${entries.length})</span><button class="btn xs" data-act="safety-refresh">Aktualisieren</button></div>
    <div class="card" style="padding:0;overflow:hidden">
      ${entries.length ? entries.slice(0, 20).map((e) => `<div class="audit-row"><span class="pill ${e.status === 'succeeded' || e.status === 'done' || e.status === 'send' ? 'g' : e.status === 'failed' || e.status === 'blocked' ? 'r' : ''}">${esc(e.kind || 'log')}</span><div style="min-width:0"><b style="font-size:12px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.title)}</b><span class="tiny muted" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.detail || e.status)}</span></div><span class="tiny muted mono">${esc((e.at || '').slice(0, 16).replace('T', ' '))}</span></div>`).join('') : '<div class="small sub" style="padding:14px">Noch keine protokollierten externen Aktionen oder Freigaben.</div>'}
    </div>`;
  }
  return remoteTabHtml();
}
J.page('settings', {
  title: () => J.t('Einstellungen', 'Settings'), icon: 'gear', sub: () => (TABS().find((t) => t[0] === ST.tab) || TABS()[0])[1],
  onGo: (o) => { if (o.tab) ST.tab = o.tab; if (J.isRemote && ST.tab === 'orb') ST.tab = 'devices'; if (ST.tab === 'devices' && !J.isRemote) loadRemote(true); if (ST.tab === 'tools') loadLiveTools(true); if (ST.tab === 'voice') loadVoiceCatalog(true); if (ST.tab === 'safety') loadSafetyData(true); },
  after: orbPreview,
  render() { J.setCtx({ activeView: 'settings', tab: ST.tab, selection: null }); const allTabs = TABS(); const tabs = J.isRemote ? allTabs.filter(([k]) => ['lang', 'devices', 'appearance', 'chat'].includes(k)) : allTabs; return `<div style="display:flex;gap:28px;max-width:1040px"><nav class="setnav" aria-label="${J.t('Einstellungen', 'Settings')}">${tabs.map(([k, l, i]) => `<button class="${ST.tab === k ? 'on' : ''}" data-act="set-tab" data-v="${k}" ${ST.tab === k ? 'aria-current="page"' : ''}>${ic(i, 15)}${k === 'devices' && J.isRemote ? 'Web-Client' : l}</button>`).join('')}</nav><div class="sp" style="min-width:0">${settingsBody()}</div></div>`; },
  prd: {
    goal: 'All personal configuration in one place, reached only through the gear at the bottom of the sidebar.',
    functions: ['Profile, Second Brain folder, language, main model', 'Appearance: V1 Dark / V2 Light + 6 accent colors + density (theme is never in a page header)', 'Inbox sources: add/remove apps and several accounts per app (e.g. Outlook · Uni + Work)', 'Calendar: visible hours (presets or custom), working hours, default event length', 'Chat & avatar: 4 chat styles with live previews, 4 Tandem avatars', 'Floating orb: color, follow cursor, dock in ask bar, hotkeys', 'Notifications & motion: banner types, quiet hours, motion map with previews', 'Agent tools: every dialog → tool signature', 'Safety and iPhone/CarPlay pairing'],
    data: ['Preferences in ~/Tandem/Data/settings.json (prototype: localStorage)'],
    notify: ['Changes apply instantly, no save button'],
    decisions: ['Only V1 + V2 layouts, plus color customization', 'Only the gear opens Settings; the profile picture opens status + devices', 'Chat style is chosen only here, not in the chat header'],
  },
});
J.act['set-tab'] = (el) => { ST.tab = el.dataset.v; if (ST.tab === 'tools') loadLiveTools(true); if (ST.tab === 'voice') loadVoiceCatalog(true); if (ST.tab === 'safety') loadSafetyData(true); J.refresh(); };
J.act['safety-refresh'] = () => { loadSafetyData(true); };
J.act['safety-backup'] = async () => {
  try {
    const res = await request('workspace.backup', {});
    ST.backupInfo = res;
    J.toast({ kind: 'ok', title: 'Backup erstellt', body: `${res.name} (${res.sizeLabel})` });
    J.refresh();
  } catch (e) {
    J.toast({ kind: 'warn', title: 'Backup fehlgeschlagen', body: e?.message || String(e) });
  }
};
J.act['voice-prov'] = (el) => { ST.voiceProvider = el.dataset.v; J.refresh(); };
J.inp['voice-filter'] = (el) => { ST.voiceFilter = el.value; J.refresh(); };
J.inp['voice-custom'] = async (el) => {
  try {
    const res = await request('voice.configure', { tts: ST.voiceProvider, customVoiceId: el.value.trim() });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
  } catch {}
};
J.act['voice-cfg'] = async (el) => {
  try {
    const res = await request('voice.configure', { [el.dataset.k]: el.dataset.v });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
    J.refresh();
  } catch (e) { J.toast({ kind: 'warn', title: 'Voice-Einstellung fehlgeschlagen', body: e?.message || String(e) }); }
};
J.act['voice-speed'] = async (el) => {
  try {
    const res = await request('voice.configure', { speechSpeed: Number(el.dataset.v) });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
    J.refresh();
  } catch {}
};
J.act['voice-beats'] = async () => {
  const cur = ST.voiceCat?.config?.beatsEnabled !== false;
  try {
    const res = await request('voice.configure', { beatsEnabled: !cur });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
    J.refresh();
  } catch {}
};
J.act['voice-replies'] = async () => {
  const cur = ST.voiceCat?.config?.replies === 'voice';
  try {
    const res = await request('voice.configure', { replies: cur ? 'text' : 'voice' });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
    J.refresh();
  } catch {}
};
J.act['voice-pick'] = async (el) => {
  try {
    const res = await request('voice.configure', { tts: el.dataset.p, voice: el.dataset.v });
    if (ST.voiceCat && res?.config) ST.voiceCat.config = { ...ST.voiceCat.config, ...res.config };
    J.toast({ kind: 'ok', title: 'Stimme aktiv', body: `${el.dataset.v} (${el.dataset.p})` });
    J.refresh();
  } catch (e) { J.toast({ kind: 'warn', title: 'Stimme konnte nicht gesetzt werden', body: e?.message || String(e) }); }
};
J.act['voice-preview'] = async (el) => {
  try {
    await request('voice.preview', { provider: el.dataset.p, voice: el.dataset.v, lang: ST.voiceCat?.config?.speechLang || 'de-DE', speed: ST.voiceCat?.config?.speechSpeed || 1.0 });
    J.toast({ kind: 'info', title: `Probehören · ${el.dataset.v}`, body: 'Stimmprobe wird abgespielt…' });
  } catch (e) { J.toast({ kind: 'warn', title: 'Probehören fehlgeschlagen', body: e?.message || String(e) }); }
};
J.act['cal-preset'] = (el) => J.set({ calH0: +el.dataset.a, calH1: +el.dataset.b }).then(J.refresh);
J.act['cal-len'] = (el) => J.set({ evLen: +el.dataset.v }).then(J.refresh);
J.inp['cal-h'] = (el) => J.set({ [el.dataset.k]: +el.value }).then(J.refresh);
J.act['hk-swap'] = async () => {
  const hk = swapTalkTypeHotkeys(J.S.hotkeys);
  await J.set({ hotkeys: hk });
  if (globalThis.__TAURI__?.core?.invoke) {
    await globalThis.__TAURI__.core.invoke('sidecar_send', { msg: { type: 'set_keys', talk: hk.talk, write: hk.type, highlight: hk.area } }).catch(() => {});
  }
  J.refresh();
};
J.inp['set-hk'] = async (el) => {
  const slot = el.dataset.v;
  const hk = normalizeHotkeys(J.S.hotkeys);
  if (slot === 'workspace') hk.workspace = el.value;
  else {
    const picked = el.value.split(',').map((x) => x.trim()).filter(Boolean);
    if (slot === 'talk' && sameChord(picked, hk.type)) hk.type = hk.talk;
    else if (slot === 'type' && sameChord(picked, hk.talk)) hk.talk = hk.type;
    hk[slot] = picked;
  }
  await J.set({ hotkeys: hk });
  if (globalThis.__TAURI__?.core?.invoke) {
    const invoke = globalThis.__TAURI__.core.invoke;
    if (slot === 'workspace') await invoke('set_workspace_hotkey', { accel: hk.workspace }).catch((e) => J.toast({ kind: 'warn', title: 'Shortcut could not be bound', body: String(e) }));
    else await invoke('sidecar_send', { msg: { type: 'set_keys', talk: hk.talk, write: hk.type, highlight: hk.area } }).catch(() => {});
  }
  J.refresh();
};
const setP = async (k, v) => { await J.set({ [k]: v }); J.drawOrb(); J.render(); };
J.act['set-theme'] = (el) => setP('theme', el.dataset.v);
J.act['set-mail-view'] = (el) => {
  const v = ['smart_adaptive', 'adaptive', 'digest'].includes(el.dataset.v) ? el.dataset.v : 'smart_adaptive';
  return setP('mailView', v);
};
J.act['unmute-sender'] = async (el) => {
  const sender = el.dataset.sender;
  if (!sender) return;
  el.disabled = true;
  try {
    await request('connectors.unmute_sender', { sender });
    await setSettings({});
    J.toast({ kind: 'ok', title: J.t('Absender entblockt', 'Sender unblocked'), body: sender });
    J.refresh();
  } catch (e) {
    J.toast({ kind: 'warn', title: J.t('Konnte nicht entblocken', 'Could not unblock'), body: e?.message || String(e) });
    el.disabled = false;
  }
};
J.act['set-lang'] = async (el) => { const v = el.dataset.v === 'en' ? 'en' : 'de'; await J.set({ 'ui.lang': v }); J.render(); };
J.act['set-reply-lang'] = async (el) => { const v = ['auto', 'de', 'en'].includes(el.dataset.v) ? el.dataset.v : 'auto'; await J.set({ 'ui.replyLang': v }); J.refresh(); };
J.act['set-accent'] = (el) => setP('accent', el.dataset.v);
J.act['set-density'] = (el) => setP('density', el.dataset.v);
J.act['set-orb-look'] = (el) => setP(el.dataset.k, el.dataset.v);
J.act['set-orb'] = (el) => setP('orbTheme', el.dataset.v);
J.act['set-av'] = (el) => setP('jarvisAv', el.dataset.v);
J.act['set-follow'] = () => setP('orbFollow', !J.S.orbFollow);
J.act['set-orbshow'] = () => setP('orbShow', !J.S.orbShow);
J.act['set-notif'] = (el) => { const np = J.S.notifPrefs, k = el.dataset.k; J.set({ notifPrefs: { ...np, [k]: np[k] === false } }).then(J.refresh); };
J.act['set-upd-ttl'] = async (el) => {
  const days = Number(el.dataset.d);
  ST.updRetention = days;
  try { await request('updates.set_retention', { days }); J.toast({ kind: 'ok', title: `Auto-Ablauf: ${days} Tage`, body: 'Ältere Updates werden automatisch entfernt.' }); } catch (e) { J.toast({ kind: 'warn', title: 'Nicht gespeichert', body: e.message || String(e) }); }
  J.refresh();
};
J.act['demo-toast'] = () => J.notify({ kind: 'priority', title: 'Priority · Verein', body: 'Example banner.', go: 'inbox' });
J.act['demo-fly'] = (el) => J.fly(el, '.si[data-nav="projects"]', 'Rechnung → Admin & Finanzen');
J.act['demo-send'] = () => J.go('inbox', { thread: 't1' });
J.act['demo-shift'] = () => { // only the movement; the event stays where it is
  J.go('calendar');
  setTimeout(() => document.querySelector('#stage .ev')?.animate([{ translate: '0 0' }, { translate: '0 23px', offset: .4 }, { translate: '0 23px', offset: .7 }, { translate: '0 0' }], { duration: 1800, easing: 'cubic-bezier(.2,.8,.2,1)' }), 500);
};
J.act['demo-pulse'] = () => J.orbPulse();
J.act['remote-toggle'] = async () => {
  if (!ST.remote || ST.remoteBusy) return;
  ST.remoteBusy = true; J.refresh();
  try { ST.remote = ST.remote.serveActive ? await request('remote.disable', { port: ST.remote.port }) : await request('remote.enable', { port: ST.remote.port }); ST.remoteErr = ''; }
  catch (e) { ST.remoteErr = e?.message || 'Konnte Tailscale Serve nicht umschalten.'; }
  finally { ST.remoteBusy = false; J.refresh(); }
};
J.act['remote-copy'] = async () => {
  const url = ST.remote?.url || '';
  if (!url) return;
  try { await navigator.clipboard.writeText(url); J.toast({ kind: 'ok', title: 'Link kopiert', body: url }); } catch { J.toast({ kind: 'ok', title: 'Link bereit', body: url }); }
};
J.act['remote-copy-pair'] = async () => {
  const url = ST.remote?.url || '';
  const code = ST.remote?.pairingCode || '';
  if (!url || !code) return;
  const pairUri = `tandem://pair?host=${encodeURIComponent(url)}&code=${encodeURIComponent(code)}`;
  try { await navigator.clipboard.writeText(pairUri); J.toast({ kind: 'ok', title: 'iOS Pairing-Link kopiert', body: 'In TandemRemote öffnen oder als QR teilen.' }); } catch { J.toast({ kind: 'ok', title: 'iOS Pairing-Link bereit', body: pairUri }); }
};
J.act['remote-rotate'] = async () => {
  try { const res = await request('remote.rotate_code'); ST.remote = res.status || ST.remote; J.toast({ kind: 'ok', title: 'Neuer Gerätecode', body: res.pairingCode }); }
  catch (e) { ST.remoteErr = e?.message || 'Code konnte nicht rotiert werden.'; }
  J.refresh();
};
J.act['remote-revoke'] = async (el) => {
  try { const res = await request('remote.revoke_device', { id: el.dataset.id }); ST.remote = res.status || ST.remote; }
  catch (e) { ST.remoteErr = e?.message || 'Gerät konnte nicht widerrufen werden.'; }
  J.refresh();
};
J.act['remote-autostart'] = async () => {
  if (!ST.remote) return;
  try { ST.remote = await request('remote.set_autostart', { enabled: !ST.remote.autostart }); }
  catch (e) { ST.remoteErr = e?.message || 'LaunchAgent konnte nicht aktualisiert werden.'; }
  J.refresh();
};
J.act['remote-caffeinate'] = async () => {
  if (!ST.remote) return;
  try { ST.remote = await request('remote.set_caffeinate', { enabled: !ST.remote.caffeinate }); }
  catch (e) { ST.remoteErr = e?.message || 'caffeinate konnte nicht umgeschaltet werden.'; }
  J.refresh();
};
J.act['remote-screen'] = async () => {
  if (!ST.remote) return;
  try { ST.remote = await request('remote.set_screen_stream', { enabled: !ST.remote.screenStream }); }
  catch (e) { ST.remoteErr = e?.message || 'Host-Screen konnte nicht umgeschaltet werden.'; }
  J.refresh();
};
J.act['remote-logout'] = async () => {
  await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  window.location.href = '/';
};
