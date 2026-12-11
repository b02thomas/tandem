import fs from 'node:fs';
import path from 'node:path';

const OUT = path.dirname(new URL(import.meta.url).pathname);

// Reusable glowing LED dot-matrix sphere SVG (matches Jarvis's Stark-HUD aesthetic)
function orbSvg(size = 84, palette = 'amber') {
  const colors = {
    amber: { core: '#FBBF24', mid: '#F59E0B', dim: '#92400E', glow: 'rgba(245,158,11,0.34)' },
    mono: { core: '#F9FAFB', mid: '#D1D5DB', dim: '#4B5563', glow: 'rgba(243,244,246,0.22)' },
    emerald: { core: '#34D399', mid: '#10B981', dim: '#065F46', glow: 'rgba(16,185,129,0.28)' },
  }[palette];
  const dots = [];
  const cx = 50, cy = 50, R = 36;
  const n = 145;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const px = cx + x * R;
    const py = cy + y * R;
    if (z < -0.25) {
      dots.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="1.15" fill="${colors.dim}" opacity="0.45"/>`);
    } else {
      const lit = Math.max(0, Math.min(1, (-x * 0.35 - y * 0.45 + z * 0.72 + 0.35)));
      const rad = (1.25 + lit * 0.95).toFixed(2);
      const fill = lit > 0.7 ? colors.core : lit > 0.35 ? colors.mid : colors.dim;
      const op = (0.45 + lit * 0.55).toFixed(2);
      dots.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${rad}" fill="${fill}" opacity="${op}"/>`);
    }
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 0 ${Math.round(size * 0.22)}px ${colors.glow});">
    <circle cx="50" cy="50" r="44" fill="url(#orbGrad-${palette})" opacity="0.24"/>
    <circle cx="50" cy="50" r="41" stroke="${colors.mid}" stroke-opacity="0.22" stroke-width="0.8" stroke-dasharray="3 4"/>
    ${dots.join('')}
    <circle cx="50" cy="50" r="8" fill="${colors.core}" opacity="0.88"/>
    <circle cx="50" cy="50" r="14" fill="${colors.mid}" opacity="0.28"/>
    <defs>
      <radialGradient id="orbGrad-${palette}" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${colors.core}"/>
        <stop offset="65%" stop-color="${colors.mid}" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="${colors.mid}" stop-opacity="0"/>
      </radialGradient>
    </defs>
  </svg>`;
}

const ICONS = {
  inbox: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>`,
  bot: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>`,
  calendar: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`,
  plug: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>`,
  brain: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/></svg>`,
  settings: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09c-.74-.02-1.25.4-1.51 1Z"/></svg>`,
  search: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  mic: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`,
  eye: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  pen: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`,
  send: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
  check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  shield: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  slack: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="3" height="8" x="13" y="2" rx="1.5"/><path d="M19 8.5V10h1.5A1.5 1.5 0 1 0 19 8.5"/><rect width="3" height="8" x="8" y="14" rx="1.5"/><path d="M5 15.5V14H3.5A1.5 1.5 0 1 0 5 15.5"/><rect width="8" height="3" x="14" y="13" rx="1.5"/><path d="M15.5 19H14v1.5a1.5 1.5 0 1 0 1.5-1.5"/><rect width="8" height="3" x="2" y="8" rx="1.5"/><path d="M8.5 5H10V3.5A1.5 1.5 0 1 0 8.5 5"/></svg>`,
  mail: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,
  phone: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,
  git: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/></svg>`,
  msg: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  window: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>`,
  phoneOff: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67"/><path d="M2 2l20 20"/><path d="M6.34 6.34A19.5 19.5 0 0 1 5.19 4.8 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/></svg>`,
};

const BASE_CSS = `
@font-face { font-family: "Martian Mono"; src: url("../assets/fonts/martian-mono.woff2") format("woff2"); font-weight: 100 800; }
@font-face { font-family: "Doto"; src: url("../assets/fonts/doto.woff2") format("woff2"); font-weight: 100 900; }
:root {
  --bg: #0B0C0F;
  --rail: #090A0D;
  --side: #12141A;
  --main: #0E1015;
  --card: #171A21;
  --hover: #1E222D;
  --line: rgba(255,255,255,0.08);
  --line-strong: rgba(255,255,255,0.14);
  --text: #F3F4F6;
  --sub: #9CA3AF;
  --muted: #6B7280;
  --amber: #F59E0B;
  --amber-soft: rgba(245,158,11,0.12);
  --amber-line: rgba(245,158,11,0.34);
  --green: #10B981;
  --green-soft: rgba(16,185,129,0.12);
  --red: #EF4444;
  --red-soft: rgba(239,68,68,0.14);
  --sans: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", sans-serif;
  --mono: "Martian Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1440px; height: 860px; overflow: hidden;
  background: var(--bg); color: var(--text);
  font-family: var(--sans); -webkit-font-smoothing: antialiased;
}
.mono { font-family: var(--mono); }
.doto { font-family: "Doto", var(--mono); }
.pill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 500;
  border: 1px solid var(--line); background: var(--card); color: var(--sub);
}
.pill.amber { border-color: var(--amber-line); background: var(--amber-soft); color: #FCD34D; }
.pill.green { border-color: rgba(16,185,129,0.3); background: var(--green-soft); color: #6EE7B7; }
.dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
.dot.amber { background: var(--amber); box-shadow: 0 0 8px rgba(245,158,11,0.65); }
.dot.green { background: var(--green); }
.dot.muted { background: var(--muted); }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  padding: 7px 13px; border-radius: 8px; font-size: 12px; font-weight: 500;
  border: 1px solid var(--line-strong); background: var(--card); color: var(--text);
}
.btn.amber { background: var(--amber); border-color: #FBBF24; color: #111827; font-weight: 600; }
.btn.ghost { background: transparent; color: var(--sub); border-color: var(--line); }
.rail {
  width: 56px; background: var(--rail); border-right: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; padding: 14px 0; gap: 10px; flex-shrink: 0;
}
.rail-btn {
  width: 36px; height: 36px; border-radius: 9px; display: flex; align-items: center; justify-content: center;
  color: var(--muted); border: 1px solid transparent; position: relative;
}
.rail-btn.active { background: var(--amber-soft); color: #FBBF24; border-color: var(--amber-line); }
.rail-btn .badge {
  position: absolute; top: 4px; right: 4px; width: 6px; height: 6px; border-radius: 50%; background: var(--amber);
}
.titlebar {
  height: 46px; background: var(--side); border-bottom: 1px solid var(--line);
  display: flex; align-items: center; justify-content: space-between; padding: 0 16px; flex-shrink: 0;
}
.lights { display: flex; gap: 8px; align-items: center; }
.lights span { width: 11px; height: 11px; border-radius: 50%; display: block; }
.lights .r { background: #FF5F56; }
.lights .y { background: #FFBD2E; }
.lights .g { background: #27C93F; }
.searchbar {
  display: flex; align-items: center; gap: 8px; width: 390px; height: 29px;
  background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 0 10px;
  color: var(--muted); font-size: 12px; justify-content: space-between;
}
.kbd {
  font-family: var(--mono); font-size: 10px; color: var(--sub);
  background: var(--card); border: 1px solid var(--line); padding: 1px 6px; border-radius: 4px;
}
.avatar {
  width: 28px; height: 28px; border-radius: 7px; background: var(--hover);
  border: 1px solid var(--line); display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600; color: var(--text); flex-shrink: 0;
}
`;

function page(title, bodyHtml, extraCss = '') {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${BASE_CSS}\n${extraCss}</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

function railHtml(activeIdx = 0) {
  const items = [
    { icon: ICONS.inbox, badge: true },
    { icon: ICONS.bot },
    { icon: ICONS.calendar },
    { icon: ICONS.plug },
    { icon: ICONS.brain },
  ];
  return `<aside class="rail">
    <div style="width:34px;height:34px;border-radius:9px;background:#171A21;border:1px solid var(--amber-line);display:flex;align-items:center;justify-content:center;margin-bottom:8px;">
      ${orbSvg(26, 'amber')}
    </div>
    ${items.map((it, i) => `<div class="rail-btn ${i === activeIdx ? 'active' : ''}">${it.icon}${it.badge ? '<span class="badge"></span>' : ''}</div>`).join('')}
    <div style="margin-top:auto;" class="rail-btn">${ICONS.settings}</div>
  </aside>`;
}

function titlebarHtml(crumb, rightExtra = '') {
  return `<header class="titlebar">
    <div style="display:flex;align-items:center;gap:14px;">
      <div class="lights"><span class="r"></span><span class="y"></span><span class="g"></span></div>
      <div style="font-size:12px;color:var(--sub);display:flex;align-items:center;gap:8px;">
        <span style="color:var(--text);font-weight:600;">Jarvis Workspace</span>
        <span style="color:var(--muted);">/</span>
        <span>${crumb}</span>
      </div>
    </div>
    <div class="searchbar">
      <span style="display:flex;align-items:center;gap:7px;">${ICONS.search} Search messages, notes, or ask Jarvis...</span>
      <span class="kbd">⌘K</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      ${rightExtra}
      <span class="pill amber"><span class="dot amber"></span>Gemini Live Ready</span>
    </div>
  </header>`;
}

// ------------------------------------------------------------
// 01: Full Persistent Desktop Workspace + Floating Orb
// ------------------------------------------------------------
const html01 = page('01 Desktop Shell', `
<div class="desktop-bg">
  <div class="app-win">
    ${titlebarHtml('Unified Inbox', '<span class="pill green"><span class="dot green"></span>Composio Synced</span>')}
    <div class="workspace">
      ${railHtml(0)}
      <aside class="slack-side">
        <div class="side-hdr">
          <span>INBOX CHANNELS</span>
          <span class="mono" style="color:var(--amber);">12</span>
        </div>
        <div class="ch active"><span class="ch-l">${ICONS.inbox} All Unread</span><span class="cnt">12</span></div>
        <div class="ch"><span class="ch-l">${ICONS.slack} Slack</span><span class="cnt">4</span></div>
        <div class="ch"><span class="ch-l">${ICONS.mail} Gmail</span><span class="cnt">5</span></div>
        <div class="ch"><span class="ch-l">${ICONS.msg} WhatsApp</span><span class="cnt">2</span></div>
        <div class="ch"><span class="ch-l">${ICONS.git} GitHub</span><span class="cnt">1</span></div>

        <div class="side-hdr" style="margin-top:18px;">
          <span>ACTIVE AGENTS</span>
          <span class="mono" style="color:var(--green);">3</span>
        </div>
        <div class="agent-row"><span class="dot green"></span><div><div class="a-name">Triage Scout</div><div class="a-sub">Scanning #product-eng</div></div></div>
        <div class="agent-row"><span class="dot amber"></span><div><div class="a-name">Calendar Ops</div><div class="a-sub">Drafting Thu prep</div></div></div>
        <div class="agent-row"><span class="dot muted"></span><div><div class="a-name">Research Writer</div><div class="a-sub">Idle · _research/</div></div></div>

        <div class="side-foot">
          <div style="font-size:11px;color:var(--sub);">Second Brain Vault</div>
          <div class="mono" style="font-size:10px;color:var(--muted);margin-top:2px;">~/Desktop/Benedikt OS</div>
        </div>
      </aside>

      <main class="center-thread">
        <div class="thread-top">
          <div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:15px;font-weight:600;">#product-eng</span>
              <span class="pill">Slack · Composio</span>
            </div>
            <div style="font-size:11px;color:var(--muted);margin-top:3px;">Marcus Vance, Elena Rostova · 4 unread messages</div>
          </div>
          <div style="display:flex;gap:8px;">
            <span class="btn ghost">Summarize Thread</span>
            <span class="btn">Open in Slack</span>
          </div>
        </div>

        <div class="thread-body">
          <div class="msg-item">
            <div class="avatar">MV</div>
            <div class="msg-col">
              <div class="msg-meta"><strong>Marcus Vance</strong> <span class="mono">09:42</span></div>
              <p class="msg-p">We locked the Q4 release branch for the voice router. Before Thursday's sync, can you confirm whether the Composio OAuth callback stays local on <code>127.0.0.1:4190</code> and if the CarPlay bridge needs Tailscale MagicDNS enabled?</p>
            </div>
          </div>

          <div class="msg-item">
            <div class="avatar">ER</div>
            <div class="msg-col">
              <div class="msg-meta"><strong>Elena Rostova</strong> <span class="mono">09:48</span></div>
              <p class="msg-p">Also attached the updated vendor timeline in Gmail. Let's align the 14:00 review slot once Benedikt signs off.</p>
            </div>
          </div>

          <div class="jarvis-card">
            <div class="jc-head">
              <div style="display:flex;align-items:center;gap:8px;">
                ${orbSvg(20, 'amber')}
                <span style="font-size:12px;font-weight:600;color:#FCD34D;">Jarvis Context & Draft Reply</span>
                <span class="mono" style="font-size:10px;color:var(--muted);">grounded in _context/q4-roadmap.md</span>
              </div>
              <span class="pill green"><span class="dot green"></span>Safety Gate Ready</span>
            </div>
            <div class="jc-draft">
              "Confirmed — the Composio OAuth callback stays bound to localhost:4190 and secrets remain in macOS Keychain. CarPlay audio routes privately over Tailscale MagicDNS. Keeping Thursday 14:00 for the review."
            </div>
            <div class="jc-actions">
              <span class="btn ghost">Edit Draft</span>
              <span class="btn amber">${ICONS.send} Approve & Send to #product-eng</span>
            </div>
          </div>
        </div>

        <div class="composer">
          <div class="wave"><span></span><span></span><span class="tall"></span><span></span><span class="tall"></span><span></span></div>
          <span style="font-size:12.5px;color:var(--muted);flex:1;">Reply to #product-eng or ask Jarvis (⌃⌥ to speak)...</span>
          <span class="kbd">⌘↵</span>
        </div>
      </main>

      <aside class="inspector">
        <div class="insp-hdr">SECOND BRAIN CONTEXT</div>
        <div class="note-card">
          <div class="mono" style="font-size:10.5px;color:#FCD34D;">_context/q4-roadmap.md</div>
          <div style="font-size:11.5px;color:var(--sub);margin-top:5px;line-height:1.45;">Voice sidecar + Composio OAuth must keep credentials in Keychain; no external relay servers.</div>
        </div>
        <div class="note-card">
          <div class="mono" style="font-size:10.5px;color:var(--text);">projects/launch-checklist.md</div>
          <div style="font-size:11.5px;color:var(--sub);margin-top:5px;line-height:1.45;">Tailscale MagicDNS verified on Benedikt-MacBook-Pro.</div>
        </div>
        <div class="insp-hdr" style="margin-top:16px;">TODAY'S SCHEDULE</div>
        <div class="cal-mini">
          <div class="mono" style="font-size:10px;color:var(--amber);">10:00 – 11:00</div>
          <div style="font-size:12px;font-weight:500;margin-top:2px;">Product Architecture Sync</div>
        </div>
        <div class="cal-mini">
          <div class="mono" style="font-size:10px;color:var(--sub);">14:00 – 15:00</div>
          <div style="font-size:12px;font-weight:500;margin-top:2px;">Vendor Contract Review</div>
        </div>
      </aside>
    </div>
  </div>

  <!-- Floating Jarvis Orb outside the window -->
  <div class="floating-orb-wrap">
    <div class="hud-pill">
      <span class="hud-btn active">${ICONS.mic} Talk</span>
      <span class="hud-btn">${ICONS.eye} Look</span>
      <span class="hud-btn">${ICONS.pen} Draw</span>
      <span class="hud-btn">${ICONS.window} Panel</span>
    </div>
    <div class="orb-float">${orbSvg(88, 'amber')}</div>
  </div>
</div>
`, `
.desktop-bg {
  width: 100%; height: 100%; padding: 26px 34px 36px 26px;
  background: radial-gradient(circle at 88% 86%, rgba(245,158,11,0.09), transparent 38%),
              radial-gradient(circle at 18% 12%, rgba(255,255,255,0.03), transparent 42%), #07080A;
  position: relative;
}
.app-win {
  width: 100%; height: 100%; border-radius: 14px; overflow: hidden;
  border: 1px solid var(--line-strong); background: var(--bg);
  display: flex; flex-direction: column;
  box-shadow: 0 32px 90px rgba(0,0,0,0.75);
}
.workspace { flex: 1; display: flex; min-height: 0; }
.slack-side {
  width: 232px; background: var(--side); border-right: 1px solid var(--line);
  padding: 14px 12px; display: flex; flex-direction: column; flex-shrink: 0;
}
.side-hdr {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 10px; letter-spacing: 0.08em; color: var(--muted); font-weight: 600; padding: 0 8px 8px;
}
.ch {
  display: flex; justify-content: space-between; align-items: center;
  padding: 7px 9px; border-radius: 7px; font-size: 12.5px; color: var(--sub); margin-bottom: 2px;
}
.ch.active { background: var(--hover); color: var(--text); font-weight: 500; }
.ch-l { display: flex; align-items: center; gap: 8px; }
.cnt { font-family: var(--mono); font-size: 10.5px; color: var(--muted); }
.ch.active .cnt { color: var(--amber); }
.agent-row {
  display: flex; align-items: center; gap: 9px; padding: 7px 9px; border-radius: 7px;
  border: 1px solid var(--line); background: rgba(255,255,255,0.015); margin-bottom: 6px;
}
.a-name { font-size: 12px; font-weight: 500; color: var(--text); }
.a-sub { font-size: 10.5px; color: var(--muted); }
.side-foot {
  margin-top: auto; padding: 10px; border-radius: 8px; background: var(--card); border: 1px solid var(--line);
}
.center-thread { flex: 1; background: var(--main); display: flex; flex-direction: column; min-width: 0; }
.thread-top {
  padding: 14px 22px; border-bottom: 1px solid var(--line);
  display: flex; justify-content: space-between; align-items: center;
}
.thread-body { flex: 1; padding: 20px 24px; display: flex; flex-direction: column; gap: 18px; }
.msg-item { display: flex; gap: 12px; }
.msg-col { flex: 1; }
.msg-meta { font-size: 12.5px; display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.msg-meta .mono { font-size: 10.5px; color: var(--muted); }
.msg-p { font-size: 13px; line-height: 1.55; color: #D1D5DB; }
.msg-p code { font-family: var(--mono); font-size: 11.5px; background: var(--card); padding: 1px 5px; border-radius: 4px; color: #FCD34D; }
.jarvis-card {
  margin-top: 4px; padding: 14px 16px; border-radius: 10px;
  background: var(--card); border: 1px solid var(--amber-line);
}
.jc-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.jc-draft {
  font-size: 12.5px; line-height: 1.55; color: var(--text);
  padding: 10px 12px; border-radius: 8px; background: var(--main); border: 1px solid var(--line);
}
.jc-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.composer {
  margin: 0 22px 18px; padding: 10px 14px; border-radius: 10px;
  background: var(--card); border: 1px solid var(--line-strong);
  display: flex; align-items: center; gap: 12px;
}
.wave { display: flex; align-items: center; gap: 2.5px; height: 16px; }
.wave span { width: 2.5px; height: 7px; border-radius: 2px; background: var(--amber); }
.wave span.tall { height: 15px; }
.inspector {
  width: 268px; background: var(--side); border-left: 1px solid var(--line);
  padding: 16px 14px; flex-shrink: 0;
}
.insp-hdr { font-size: 10px; letter-spacing: 0.08em; color: var(--muted); font-weight: 600; margin-bottom: 10px; }
.note-card {
  padding: 10px 11px; border-radius: 8px; background: var(--card); border: 1px solid var(--line); margin-bottom: 8px;
}
.cal-mini {
  padding: 9px 11px; border-radius: 8px; background: var(--card);
  border-left: 2px solid var(--amber); border-top: 1px solid var(--line); border-right: 1px solid var(--line); border-bottom: 1px solid var(--line);
  margin-bottom: 8px;
}
.floating-orb-wrap {
  position: absolute; right: 20px; bottom: 16px; display: flex; align-items: center; gap: 10px; z-index: 20;
}
.hud-pill {
  display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-radius: 999px;
  background: rgba(18,20,26,0.94); border: 1px solid var(--line-strong);
  box-shadow: 0 14px 36px rgba(0,0,0,0.6);
}
.hud-btn {
  display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 999px;
  font-size: 11px; color: var(--sub); font-weight: 500;
}
.hud-btn.active { background: var(--amber-soft); color: #FCD34D; border: 1px solid var(--amber-line); }
.orb-float {
  width: 92px; height: 92px; border-radius: 50%; background: rgba(11,12,15,0.92);
  border: 1px solid var(--amber-line); display: flex; align-items: center; justify-content: center;
  box-shadow: 0 18px 44px rgba(0,0,0,0.75), 0 0 34px rgba(245,158,11,0.22);
}
`);

// ------------------------------------------------------------
// 02: Composio Unified Messages Inbox
// ------------------------------------------------------------
const inboxRows = [
  { name: 'Elena Rostova', src: 'Gmail', icon: ICONS.mail, time: '4m', subj: 'Contract redlines & Thursday sync', prev: 'Updated clause 4.2 in the vendor PDF; waiting on...', active: true, unread: true },
  { name: 'Marcus Vance', src: 'Slack', icon: ICONS.slack, time: '18m', subj: '#product-eng · Voice router RC2', prev: 'Can you confirm Composio OAuth callback stays local?', unread: true },
  { name: 'Nadia Al-Mansoor', src: 'WhatsApp', icon: ICONS.msg, time: '41m', subj: 'Flight & Munich arrival', prev: 'Landed early, coffee before the 14:00 walkthrough?', unread: true },
  { name: 'David Park', src: 'GitHub', icon: ICONS.git, time: '1h', subj: 'PR #184: sidecar/composio.mjs', prev: 'Requested your review on OAuth token refresh guard', unread: false },
  { name: 'Klara Lindqvist', src: 'Slack', icon: ICONS.slack, time: '2h', subj: 'DM · Design token export', prev: 'Dropped the monochrome tray SVG paths into /assets', unread: false },
  { name: 'Tomasz Nowak', src: 'Gmail', icon: ICONS.mail, time: '3h', subj: 'Invoice #4092 · Q4 Hardware', prev: 'Receipt attached for Mac mini test bench', unread: false },
];

const html02 = page('02 Unified Inbox', `
<div style="width:100%;height:100%;display:flex;flex-direction:column;">
  ${titlebarHtml('Unified Inbox', '<span class="pill green"><span class="dot green"></span>4 Apps Synced</span>')}
  <div style="flex:1;display:flex;min-height:0;">
    ${railHtml(0)}
    <section class="list-pane">
      <div class="tabs-bar">
        <span class="tab active">Needs Reply <span class="mono">7</span></span>
        <span class="tab">Agent Drafted <span class="mono">3</span></span>
        <span class="tab">Mentions <span class="mono">2</span></span>
        <span class="tab">All</span>
      </div>
      <div class="list-scroll">
        ${inboxRows.map((r) => `
          <div class="inb-row ${r.active ? 'active' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <div style="display:flex;align-items:center;gap:7px;">
                ${r.unread ? '<span class="dot amber"></span>' : '<span class="dot muted" style="opacity:0.35"></span>'}
                <span style="font-size:13px;font-weight:600;color:var(--text);">${r.name}</span>
                <span class="src-tag">${r.icon} ${r.src}</span>
              </div>
              <span class="mono" style="font-size:10.5px;color:var(--muted);">${r.time}</span>
            </div>
            <div style="font-size:12px;font-weight:500;color:#D1D5DB;margin-bottom:2px;">${r.subj}</div>
            <div style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${r.prev}</div>
          </div>
        `).join('')}
      </div>
    </section>

    <main class="detail-pane">
      <div class="det-head">
        <div>
          <div style="display:flex;align-items:center;gap:10px;">
            <h2 style="font-size:17px;font-weight:600;">Contract redlines & Thursday sync</h2>
            <span class="pill"><span class="dot green"></span>Gmail via Composio</span>
          </div>
          <div style="font-size:12px;color:var(--sub);margin-top:4px;">From Elena Rostova &lt;elena@nordicops.de&gt; · To you · Today 09:56</div>
        </div>
        <div style="display:flex;gap:8px;">
          <span class="btn ghost">Snooze</span>
          <span class="btn">Archive</span>
        </div>
      </div>

      <div class="det-body">
        <div class="email-box">
          <p>Hi Benedikt,</p>
          <p style="margin-top:10px;">Legal signed off on the revised SLA wording in clause 4.2. Only open item is whether your local desktop agent caches any Gmail thread bodies outside the user's machine.</p>
          <p style="margin-top:10px;">If we confirm zero external server storage, we can finalize ahead of Thursday's 14:00 review.</p>
        </div>

        <div class="summary-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:8px;">
              ${orbSvg(20, 'amber')}
              <span style="font-size:12.5px;font-weight:600;color:#FCD34D;">Jarvis Triage Summary</span>
            </div>
            <span class="mono" style="font-size:10.5px;color:var(--sub);">Cited: projects/vendor-review.md</span>
          </div>
          <ul class="sum-ul">
            <li>Clause 4.2 legal redlines approved; ready for signature.</li>
            <li>Action required: confirm local-only storage policy (PRIVACY.md + store.mjs).</li>
            <li>Calendar check: Thursday 14:00–15:00 slot is open on Google Calendar.</li>
          </ul>
        </div>

        <div class="draft-box">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <span style="font-size:12px;font-weight:600;color:var(--text);">Agent Drafted Reply</span>
            <span class="pill amber">${ICONS.shield} Safety Gate: Confirmation Required</span>
          </div>
          <div class="draft-text">
            Hi Elena — confirmed. Jarvis runs entirely locally on macOS; message caches and memory.json stay in ~/Jarvis/Data with 0600 permissions, and Composio tokens remain in Apple Keychain. Thursday 14:00 works on my side.
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;">
            <span class="mono" style="font-size:10.5px;color:var(--muted);">Tool: composio.gmail.send_reply · dry-run verified</span>
            <div style="display:flex;gap:8px;">
              <span class="btn ghost">Regenerate</span>
              <span class="btn">Edit</span>
              <span class="btn amber">${ICONS.send} Approve & Send</span>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</div>
`, `
.list-pane {
  width: 420px; background: var(--side); border-right: 1px solid var(--line);
  display: flex; flex-direction: column; flex-shrink: 0;
}
.tabs-bar {
  display: flex; gap: 6px; padding: 12px 14px; border-bottom: 1px solid var(--line);
}
.tab {
  font-size: 11.5px; padding: 5px 9px; border-radius: 7px; color: var(--sub);
  border: 1px solid transparent; display: inline-flex; align-items: center; gap: 5px;
}
.tab.active { background: var(--amber-soft); color: #FCD34D; border-color: var(--amber-line); font-weight: 500; }
.list-scroll { flex: 1; padding: 8px; display: flex; flex-direction: column; gap: 4px; }
.inb-row {
  padding: 12px 13px; border-radius: 9px; border: 1px solid transparent;
}
.inb-row.active { background: var(--card); border-color: var(--line-strong); }
.src-tag {
  display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; color: var(--sub);
  background: var(--bg); border: 1px solid var(--line); padding: 1px 6px; border-radius: 5px;
}
.detail-pane { flex: 1; background: var(--main); display: flex; flex-direction: column; }
.det-head {
  padding: 18px 26px; border-bottom: 1px solid var(--line);
  display: flex; justify-content: space-between; align-items: center;
}
.det-body { flex: 1; padding: 22px 26px; display: flex; flex-direction: column; gap: 16px; }
.email-box {
  padding: 16px 18px; border-radius: 10px; background: var(--side); border: 1px solid var(--line);
  font-size: 13px; line-height: 1.6; color: #E5E7EB;
}
.summary-box {
  padding: 15px 18px; border-radius: 10px; background: var(--card); border: 1px solid var(--amber-line);
}
.sum-ul { padding-left: 18px; font-size: 12.5px; line-height: 1.65; color: var(--text); }
.draft-box {
  margin-top: auto; padding: 16px 18px; border-radius: 10px; background: var(--card); border: 1px solid var(--line-strong);
}
.draft-text {
  padding: 12px 14px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line);
  font-size: 13px; line-height: 1.55; color: var(--text);
}
`);

// ------------------------------------------------------------
// 03: Composio Integrations & 1-Click OAuth Hub
// ------------------------------------------------------------
const apps = [
  { name: 'Slack', cat: 'Messaging', icon: ICONS.slack, status: 'connected', acct: 'Workspace: Core Studio', mode: 'allow', tools: '14 tools active' },
  { name: 'Gmail', cat: 'Messaging', icon: ICONS.mail, status: 'connected', acct: 'benedikt@studio-ops.de', mode: 'allow', tools: '11 tools active' },
  { name: 'Google Calendar', cat: 'Calendar', icon: ICONS.calendar, status: 'connected', acct: 'Primary + Work Calendars', mode: 'allow', tools: '8 tools active' },
  { name: 'WhatsApp', cat: 'Messaging', icon: ICONS.msg, status: 'disconnected', acct: 'OAuth / Business Bridge', mode: 'off', tools: '6 tools ready' },
  { name: 'GitHub', cat: 'Engineering', icon: ICONS.git, status: 'connected', acct: 'org/steve · EricTechPro', mode: 'readonly', tools: '19 tools active' },
  { name: 'Linear', cat: 'Engineering', icon: ICONS.bot, status: 'disconnected', acct: 'Issue triage & cycles', mode: 'off', tools: '9 tools ready' },
];

const html03 = page('03 Composio Hub', `
<div style="width:100%;height:100%;display:flex;flex-direction:column;">
  ${titlebarHtml('Integrations (Composio)', '<span class="pill green"><span class="dot green"></span>Composio Keychain Active</span>')}
  <div style="flex:1;display:flex;min-height:0;">
    ${railHtml(3)}
    <main class="hub-main">
      <div class="hub-top">
        <div>
          <h1 style="font-size:21px;font-weight:600;letter-spacing:-0.02em;">Connected Apps & OAuth Hub</h1>
          <p style="font-size:13px;color:var(--sub);margin-top:4px;">Sign in once via Composio Managed OAuth. Tokens stay encrypted in macOS Keychain; every write tool routes through <span class="mono" style="color:#FCD34D;">safety.mjs</span>.</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="pill green"><span class="dot green"></span>Composio Entity: benedikt_mac</span>
          <span class="btn">Manage API Key</span>
        </div>
      </div>

      <div class="filter-bar">
        <div class="cat-pills">
          <span class="tab active">All (250+)</span>
          <span class="tab">Messaging</span>
          <span class="tab">Calendar</span>
          <span class="tab">Engineering</span>
          <span class="tab">Knowledge</span>
        </div>
        <div class="search-mini">${ICONS.search} Filter integrations...</div>
      </div>

      <div class="cards-grid">
        ${apps.map((a) => `
          <div class="int-card ${a.status === 'connected' ? 'on' : ''}">
            <div class="ic-top">
              <div style="display:flex;align-items:center;gap:11px;">
                <div class="ic-logo">${a.icon}</div>
                <div>
                  <div style="font-size:14px;font-weight:600;">${a.name}</div>
                  <div style="font-size:11.5px;color:var(--muted);">${a.acct}</div>
                </div>
              </div>
              ${a.status === 'connected'
                ? '<span class="pill green"><span class="dot green"></span>Connected</span>'
                : '<span class="pill">Not Connected</span>'}
            </div>

            <div class="ic-mid">
              <span class="mono" style="font-size:11px;color:var(--sub);">${a.tools}</span>
              <span class="mono" style="font-size:10.5px;color:var(--muted);">${a.cat}</span>
            </div>

            <div class="ic-bot">
              ${a.status === 'connected' ? `
                <div class="seg">
                  <span class="seg-item ${a.mode === 'readonly' ? 'sel' : ''}">Read Only</span>
                  <span class="seg-item ${a.mode === 'allow' ? 'sel-amber' : ''}">Allow Actions</span>
                </div>
                <span class="btn ghost" style="padding:5px 10px;">Reconnect</span>
              ` : `
                <span style="font-size:11px;color:var(--muted);">1-click browser OAuth</span>
                <span class="btn amber" style="padding:6px 12px;">Connect via OAuth</span>
              `}
            </div>
          </div>
        `).join('')}
      </div>

      <div class="safety-bar">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="color:var(--amber);">${ICONS.shield}</span>
          <span style="font-size:12px;color:var(--text);"><strong>Safety Gate Enforced:</strong> Outbound Slack messages, Gmail sends, and calendar edits always pause for user approval unless <code>skipAllow: true</code> is explicitly set.</span>
        </div>
        <span class="mono" style="font-size:11px;color:var(--green);">_raw/ immutable</span>
      </div>
    </main>
  </div>
</div>
`, `
.hub-main { flex: 1; background: var(--main); padding: 26px 34px; display: flex; flex-direction: column; gap: 18px; }
.hub-top { display: flex; justify-content: space-between; align-items: flex-start; }
.filter-bar { display: flex; justify-content: space-between; align-items: center; }
.cat-pills { display: flex; gap: 6px; }
.tab { font-size: 12px; padding: 6px 12px; border-radius: 8px; color: var(--sub); border: 1px solid var(--line); background: var(--side); }
.tab.active { background: var(--amber-soft); color: #FCD34D; border-color: var(--amber-line); }
.search-mini {
  width: 260px; height: 32px; border-radius: 8px; border: 1px solid var(--line); background: var(--side);
  display: flex; align-items: center; gap: 8px; padding: 0 11px; font-size: 12px; color: var(--muted);
}
.cards-grid {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; flex: 1;
}
.int-card {
  background: var(--card); border: 1px solid var(--line); border-radius: 11px;
  padding: 18px; display: flex; flex-direction: column; justify-content: space-between;
}
.int-card.on { border-color: rgba(255,255,255,0.13); }
.ic-top { display: flex; justify-content: space-between; align-items: flex-start; }
.ic-logo {
  width: 36px; height: 36px; border-radius: 9px; background: var(--side); border: 1px solid var(--line-strong);
  display: flex; align-items: center; justify-content: center; color: var(--text);
}
.ic-mid {
  display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid var(--line);
}
.ic-bot { display: flex; justify-content: space-between; align-items: center; padding-top: 12px; }
.seg { display: inline-flex; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 2px; }
.seg-item { font-size: 11px; padding: 4px 9px; border-radius: 5px; color: var(--muted); }
.seg-item.sel { background: var(--hover); color: var(--text); font-weight: 500; }
.seg-item.sel-amber { background: var(--amber-soft); color: #FCD34D; font-weight: 500; }
.safety-bar {
  padding: 12px 16px; border-radius: 9px; background: var(--side); border: 1px solid var(--amber-line);
  display: flex; justify-content: space-between; align-items: center;
}
.safety-bar code { font-family: var(--mono); font-size: 11px; color: #FCD34D; }
`);

// ------------------------------------------------------------
// 04: Grok-Style Agent Chat + Orca Subagent Console
// ------------------------------------------------------------
const html04 = page('04 Agent Chat & Subagents', `
<div style="width:100%;height:100%;display:flex;flex-direction:column;">
  ${titlebarHtml('Agent Command', '<span class="pill">Context: 18.4k / 1M</span>')}
  <div style="flex:1;display:flex;min-height:0;">
    ${railHtml(1)}
    <main class="chat-col">
      <div class="chat-bar">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="btn" style="padding:5px 11px;">Gemini 2.5 Pro · Live ▾</span>
          <div class="seg">
            <span class="seg-item">Classic</span>
            <span class="seg-item sel-amber">Gemini Live</span>
          </div>
        </div>
        <div class="mono" style="font-size:11px;color:var(--sub);">Voice: Fenrir · 16kHz PCM</div>
      </div>

      <div class="chat-scroll">
        <div class="user-turn">
          <div class="mono" style="font-size:10px;color:var(--muted);margin-bottom:5px;">BENEDIKT · VOICE TRANSCRIPT</div>
          <div style="font-size:14.5px;color:var(--text);font-weight:500;">Summarize today's unread Slack and Gmail messages, and check if anything conflicts with Thursday's calendar.</div>
        </div>

        <div class="trace-grid">
          <div class="trace-pill"><span class="dot green"></span><span class="mono">composio.slack.list_messages</span><span class="ms">142ms</span></div>
          <div class="trace-pill"><span class="dot green"></span><span class="mono">composio.gmail.search_threads</span><span class="ms">310ms</span></div>
          <div class="trace-pill"><span class="dot green"></span><span class="mono">secondbrain.read(_context/index.md)</span><span class="ms">12ms</span></div>
          <div class="trace-pill"><span class="dot green"></span><span class="mono">calendar.list_events(2026-12-10)</span><span class="ms">88ms</span></div>
        </div>

        <div class="assistant-turn">
          <div style="display:flex;align-items:center;gap:9px;margin-bottom:10px;">
            ${orbSvg(22, 'amber')}
            <span style="font-size:13px;font-weight:600;color:#FCD34D;">Jarvis</span>
            <span class="mono" style="font-size:10.5px;color:var(--muted);">4 tool calls · grounded in Second Brain</span>
          </div>
          <p style="font-size:13.5px;line-height:1.65;color:#E5E7EB;">
            You have <strong>3 priority items</strong> across Slack and Gmail:
          </p>
          <div class="resp-list">
            <div><strong>1. Elena Rostova (Gmail)</strong> — Legal approved clause 4.2. Needs confirmation that Jarvis keeps thread caches local before Thursday's 14:00 review.</div>
            <div><strong>2. Marcus Vance (Slack #product-eng)</strong> — Asking whether Composio OAuth callback stays on <code>localhost:4190</code> and if CarPlay routes over Tailscale.</div>
            <div><strong>3. Nadia Al-Mansoor (WhatsApp)</strong> — Landed early in Munich; asking to meet for coffee before 14:00.</div>
          </div>
          <div class="conflict-box">
            <span class="dot amber"></span>
            <span style="font-size:12.5px;"><strong>Calendar Conflict Detected:</strong> Thursday 14:00 overlaps between Elena's Vendor Contract Review and Nadia's Munich coffee request. Suggest moving coffee to 12:30.</span>
          </div>
        </div>
      </div>

      <div class="grok-composer">
        <div class="wave-lg"><span></span><span class="m"></span><span class="t"></span><span class="m"></span><span class="t"></span><span></span><span class="m"></span></div>
        <span style="flex:1;font-size:13px;color:var(--muted);">Ask Jarvis, trigger @composio tools, or hold ⌃⌥ to speak...</span>
        <span class="btn ghost" style="padding:5px 10px;">${ICONS.eye} Screen Look</span>
        <span class="btn amber" style="padding:6px 12px;">${ICONS.send}</span>
      </div>
    </main>

    <aside class="orca-lane">
      <div class="lane-hdr">
        <span>ORCA PARALLEL SUBAGENTS</span>
        <span class="mono" style="color:var(--amber);">2 ACTIVE</span>
      </div>

      <div class="sub-card running">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:12.5px;font-weight:600;">Inbox Triage Scout</span>
          <span class="pill amber"><span class="dot amber"></span>Running</span>
        </div>
        <div class="mono" style="font-size:10.5px;color:var(--sub);margin-top:6px;">model: gemini-2.5-flash</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:6px;">Drafting replies for 3 unread WhatsApp & Slack threads...</div>
        <div class="prog"><div class="prog-fill" style="width:68%;"></div></div>
      </div>

      <div class="sub-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:12.5px;font-weight:600;">Calendar Prep Writer</span>
          <span class="pill green"><span class="dot green"></span>Done</span>
        </div>
        <div class="mono" style="font-size:10.5px;color:var(--sub);margin-top:6px;">model: claude-sonnet</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:6px;">Saved brief to _research/thu-sync-prep.md</div>
      </div>

      <div class="sub-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:12.5px;font-weight:600;">GitHub PR Watcher</span>
          <span class="pill">Idle</span>
        </div>
        <div class="mono" style="font-size:10.5px;color:var(--sub);margin-top:6px;">model: ollama/qwen3-coder</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:6px;">Next check in 12m · org/steve</div>
      </div>
    </aside>
  </div>
</div>
`, `
.chat-col { flex: 1; background: var(--main); display: flex; flex-direction: column; min-width: 0; }
.chat-bar {
  padding: 12px 24px; border-bottom: 1px solid var(--line);
  display: flex; justify-content: space-between; align-items: center;
}
.seg { display: inline-flex; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 2px; }
.seg-item { font-size: 11px; padding: 4px 10px; border-radius: 5px; color: var(--muted); }
.seg-item.sel-amber { background: var(--amber-soft); color: #FCD34D; font-weight: 600; }
.chat-scroll { flex: 1; padding: 24px 36px; display: flex; flex-direction: column; gap: 16px; }
.user-turn {
  align-self: flex-end; max-width: 680px; padding: 13px 17px; border-radius: 12px;
  background: var(--card); border: 1px solid var(--line-strong);
}
.trace-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
.trace-pill {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 8px;
  background: var(--side); border: 1px solid var(--line); font-size: 11px; color: var(--text);
}
.trace-pill .ms { margin-left: auto; font-family: var(--mono); font-size: 10px; color: var(--muted); }
.assistant-turn {
  padding: 18px 20px; border-radius: 12px; background: var(--side); border: 1px solid var(--line);
}
.resp-list { display: flex; flex-direction: column; gap: 9px; margin-top: 10px; font-size: 13px; line-height: 1.55; color: #D1D5DB; }
.resp-list code { font-family: var(--mono); font-size: 11.5px; color: #FCD34D; background: var(--card); padding: 1px 5px; border-radius: 4px; }
.conflict-box {
  margin-top: 14px; padding: 11px 14px; border-radius: 8px; background: var(--amber-soft);
  border: 1px solid var(--amber-line); display: flex; align-items: center; gap: 10px; color: #FDE68A;
}
.grok-composer {
  margin: 0 36px 20px; padding: 11px 14px; border-radius: 12px;
  background: var(--card); border: 1px solid var(--line-strong); display: flex; align-items: center; gap: 12px;
}
.wave-lg { display: flex; align-items: center; gap: 3px; height: 20px; }
.wave-lg span { width: 3px; height: 7px; border-radius: 2px; background: var(--amber); }
.wave-lg span.m { height: 13px; }
.wave-lg span.t { height: 19px; }
.orca-lane {
  width: 310px; background: var(--side); border-left: 1px solid var(--line);
  padding: 16px 14px; display: flex; flex-direction: column; gap: 10px; flex-shrink: 0;
}
.lane-hdr {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 10px; letter-spacing: 0.08em; color: var(--muted); font-weight: 600; margin-bottom: 4px;
}
.sub-card {
  padding: 13px; border-radius: 9px; background: var(--card); border: 1px solid var(--line);
}
.sub-card.running { border-color: var(--amber-line); }
.prog { height: 4px; border-radius: 4px; background: var(--bg); margin-top: 10px; overflow: hidden; }
.prog-fill { height: 100%; background: var(--amber); border-radius: 4px; }
`);

// ------------------------------------------------------------
// 05: Integrated Calendar & Commitments Workspace
// ------------------------------------------------------------
const days = ['Mon 7', 'Tue 8', 'Wed 9', 'Thu 10', 'Fri 11'];
const hours = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'];

const html05 = page('05 Calendar Workspace', `
<div style="width:100%;height:100%;display:flex;flex-direction:column;">
  ${titlebarHtml('Calendar & Commitments', '<span class="pill amber"><span class="dot amber"></span>3 Synced Sources</span>')}
  <div style="flex:1;display:flex;min-height:0;">
    ${railHtml(2)}
    <main class="cal-main">
      <div class="cal-top">
        <div style="display:flex;align-items:center;gap:14px;">
          <h2 style="font-size:18px;font-weight:600;">December 2026</h2>
          <div class="seg">
            <span class="seg-item">Day</span>
            <span class="seg-item sel-amber">Week</span>
            <span class="seg-item">Agenda</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="pill green"><span class="dot green"></span>Google Calendar</span>
          <span class="pill"><span class="dot green"></span>Apple Calendar</span>
          <span class="pill amber"><span class="dot amber"></span>Jarvis Commitments</span>
          <span class="btn amber">+ New Event</span>
        </div>
      </div>

      <div class="grid-wrap">
        <div class="day-hdrs">
          <div></div>
          ${days.map((d, i) => `<div class="day-h ${i === 3 ? 'today' : ''}">${d}</div>`).join('')}
        </div>
        <div class="time-grid">
          <div class="time-col">
            ${hours.map((h) => `<div class="t-lbl mono">${h}</div>`).join('')}
          </div>
          <div class="cols">
            ${days.map((_, i) => `<div class="day-col ${i === 3 ? 'today-col' : ''}"></div>`).join('')}
            <!-- Events positioned cleanly -->
            <div class="ev slate" style="left:calc(0% + 6px);width:calc(20% - 12px);top:42px;height:72px;">
              <div class="mono ev-t">09:30 – 10:30</div>
              <div class="ev-name">Weekly Standup</div>
              <div class="ev-src">Google Calendar</div>
            </div>
            <div class="ev amber" style="left:calc(20% + 6px);width:calc(20% - 12px);top:78px;height:76px;">
              <div class="mono ev-t">10:00 – 11:00</div>
              <div class="ev-name">Product Architecture Sync</div>
              <div class="ev-src">Selected · Prep Ready</div>
            </div>
            <div class="ev slate" style="left:calc(40% + 6px);width:calc(20% - 12px);top:220px;height:68px;">
              <div class="mono ev-t">12:00 – 13:00</div>
              <div class="ev-name">Deep Work: Sidecar Bridge</div>
              <div class="ev-src">Apple Calendar</div>
            </div>
            <div class="ev amber-dash" style="left:calc(60% + 6px);width:calc(20% - 12px);top:240px;height:56px;">
              <div class="mono ev-t">12:30</div>
              <div class="ev-name">Coffee w/ Nadia (Suggested)</div>
            </div>
            <div class="ev slate" style="left:calc(60% + 6px);width:calc(20% - 12px);top:340px;height:76px;">
              <div class="mono ev-t">14:00 – 15:00</div>
              <div class="ev-name">Vendor Contract Review</div>
              <div class="ev-src">Elena Rostova · Meet</div>
            </div>
            <div class="ev amber-dash" style="left:calc(80% + 6px);width:calc(20% - 12px);top:440px;height:58px;">
              <div class="mono ev-t">15:30 · Recurring</div>
              <div class="ev-name">Jarvis: Send Weekly Brief</div>
            </div>
            <!-- Current time indicator -->
            <div class="now-line" style="top:148px;"><span class="now-dot"></span></div>
          </div>
        </div>
      </div>
    </main>

    <aside class="cal-prep">
      <div class="insp-hdr">SELECTED EVENT</div>
      <div class="prep-card">
        <span class="pill amber" style="margin-bottom:8px;">Tue Dec 8 · 10:00–11:00</span>
        <div style="font-size:15px;font-weight:600;">Product Architecture Sync</div>
        <div style="font-size:12px;color:var(--sub);margin-top:4px;">Marcus Vance, Elena Rostova, David Park</div>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <span class="btn amber" style="flex:1;">Join Call</span>
          <span class="btn ghost">Reschedule</span>
        </div>
      </div>

      <div class="insp-hdr" style="margin-top:16px;">PREP FROM SECOND BRAIN</div>
      <div class="prep-card">
        <div class="mono" style="font-size:10.5px;color:#FCD34D;margin-bottom:8px;">_context/architecture-notes.md</div>
        <ul style="padding-left:16px;font-size:12px;line-height:1.6;color:#D1D5DB;">
          <li>Sidecar stays on bundled Node v24.22.2 for voice stability.</li>
          <li>Composio OAuth flows map directly into safety.mjs gates.</li>
          <li>CarPlay Phase 1 uses CallKit + Tailscale audio bridge.</li>
        </ul>
      </div>

      <div class="cal-ask">
        <div style="font-size:11px;color:var(--sub);margin-bottom:7px;">Schedule or move with Jarvis</div>
        <div class="cal-input">
          <span style="font-size:12px;color:var(--muted);">"Block 2h focus tomorrow morning..."</span>
          <span style="color:var(--amber);">${ICONS.send}</span>
        </div>
      </div>
    </aside>
  </div>
</div>
`, `
.cal-main { flex: 1; background: var(--main); display: flex; flex-direction: column; min-width: 0; }
.cal-top {
  padding: 16px 24px; border-bottom: 1px solid var(--line);
  display: flex; justify-content: space-between; align-items: center;
}
.seg { display: inline-flex; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 2px; }
.seg-item { font-size: 11.5px; padding: 4px 10px; border-radius: 5px; color: var(--muted); }
.seg-item.sel-amber { background: var(--amber-soft); color: #FCD34D; font-weight: 600; }
.grid-wrap { flex: 1; display: flex; flex-direction: column; padding: 14px 20px 18px; }
.day-hdrs { display: grid; grid-template-columns: 60px repeat(5, 1fr); margin-bottom: 8px; }
.day-h { text-align: center; font-size: 12px; font-weight: 500; color: var(--sub); padding: 6px 0; }
.day-h.today { color: #FCD34D; font-weight: 600; }
.time-grid { flex: 1; display: flex; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--side); }
.time-col { width: 60px; border-right: 1px solid var(--line); display: flex; flex-direction: column; justify-content: space-between; padding: 12px 0; }
.t-lbl { font-size: 10px; color: var(--muted); text-align: center; }
.cols { flex: 1; display: grid; grid-template-columns: repeat(5, 1fr); position: relative; background: repeating-linear-gradient(to bottom, transparent 0, transparent 67px, rgba(255,255,255,0.04) 68px); }
.day-col { border-right: 1px solid var(--line); height: 100%; }
.day-col:last-child { border-right: none; }
.day-col.today-col { background: rgba(245,158,11,0.025); }
.ev {
  position: absolute; border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; justify-content: center;
}
.ev.slate { background: var(--card); border: 1px solid var(--line-strong); border-left: 3px solid #6B7280; }
.ev.amber { background: rgba(245,158,11,0.13); border: 1px solid var(--amber-line); border-left: 3px solid var(--amber); }
.ev.amber-dash { background: rgba(245,158,11,0.06); border: 1px dashed var(--amber-line); }
.ev-t { font-size: 9.5px; color: var(--amber); }
.ev.slate .ev-t { color: var(--sub); }
.ev-name { font-size: 12px; font-weight: 600; color: var(--text); margin-top: 2px; }
.ev-src { font-size: 10.5px; color: var(--muted); margin-top: 2px; }
.now-line { position: absolute; left: 0; right: 0; height: 1px; background: var(--amber); z-index: 5; }
.now-dot { position: absolute; left: 20%; top: -3.5px; width: 8px; height: 8px; border-radius: 50%; background: var(--amber); }
.cal-prep { width: 310px; background: var(--side); border-left: 1px solid var(--line); padding: 18px 16px; display: flex; flex-direction: column; }
.insp-hdr { font-size: 10px; letter-spacing: 0.08em; color: var(--muted); font-weight: 600; margin-bottom: 10px; }
.prep-card { padding: 14px; border-radius: 10px; background: var(--card); border: 1px solid var(--line); }
.cal-ask { margin-top: auto; padding: 12px; border-radius: 10px; background: var(--card); border: 1px solid var(--line-strong); }
.cal-input { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; border-radius: 7px; background: var(--bg); border: 1px solid var(--line); }
`);

// ------------------------------------------------------------
// 06: Floating Orb Overlay & Custom Icon System
// ------------------------------------------------------------
const html06 = page('06 Floating Orb & Icons', `
<div class="split-showcase">
  <div class="left-panel">
    <div class="eyebrow mono">SURFACE 01 · ALWAYS-ON DESKTOP OVERLAY</div>
    <h2 style="font-size:22px;font-weight:600;margin-top:6px;">Floating Orb & Instant HUD</h2>
    <p style="font-size:13px;color:var(--sub);margin-top:6px;">Stays visible above all macOS windows and fullscreen spaces while the full Workspace runs independently.</p>

    <div class="mac-corner">
      <div class="ghost-app">
        <div class="lights" style="margin-bottom:14px;"><span class="r"></span><span class="y"></span><span class="g"></span></div>
        <div class="ghost-line" style="width:72%;"></div>
        <div class="ghost-line" style="width:54%;"></div>
        <div class="ghost-line" style="width:84%;"></div>
        <div class="ghost-box">
          <div style="font-size:12px;color:var(--sub);">Active App Window Behind Overlay</div>
          <div class="mono" style="font-size:10.5px;color:var(--muted);margin-top:4px;">Click-through transparent webview (desktop.html)</div>
        </div>
      </div>

      <div class="bubble-tip">
        <div class="mono" style="font-size:10px;color:#FCD34D;margin-bottom:4px;">LIVE VOICE REPLY</div>
        <div style="font-size:12.5px;color:var(--text);">"Moved Thursday's coffee to 12:30 and drafted your reply to Elena."</div>
      </div>

      <div class="float-cluster">
        <div class="hud-pill">
          <span class="hud-btn active">${ICONS.mic} Talk <span class="kbd">⌃⌥</span></span>
          <span class="hud-btn">${ICONS.eye} Look <span class="kbd">⌃⌘</span></span>
          <span class="hud-btn">${ICONS.pen} Draw</span>
          <span class="hud-btn">${ICONS.window} Workspace</span>
        </div>
        <div class="orb-circle">${orbSvg(106, 'amber')}</div>
      </div>
    </div>
  </div>

  <div class="right-panel">
    <div class="eyebrow mono">SURFACE 02 · CUSTOM MACOS ICON SYSTEM</div>
    <h2 style="font-size:22px;font-weight:600;margin-top:6px;">Dock Icon, Menu Bar & Orb Themes</h2>

    <div class="icon-card">
      <div class="squircle">${orbSvg(74, 'amber')}</div>
      <div>
        <div style="font-size:14.5px;font-weight:600;">macOS Dock & App Icon</div>
        <div class="mono" style="font-size:11px;color:var(--amber);margin-top:3px;">src-tauri/icons/icon.icns</div>
        <p style="font-size:12px;color:var(--sub);margin-top:6px;line-height:1.5;">Obsidian squircle housing the LED sphere with brushed precision bezel. Appears in Dock & Cmd+Tab when Workspace mode is enabled.</p>
      </div>
    </div>

    <div class="icon-card col">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <span style="font-size:14px;font-weight:600;">Menu Bar Tray States</span>
        <span class="mono" style="font-size:11px;color:var(--muted);">main.rs · tray_image()</span>
      </div>
      <div class="tray-row">
        <div class="tray-state">
          <div class="menubar-sim"><span class="tray-dot-ring"></span><span class="mono" style="font-size:10px;">Thu 21:04</span></div>
          <span style="font-size:11px;color:var(--sub);">Idle (Template)</span>
        </div>
        <div class="tray-state">
          <div class="menubar-sim"><span class="tray-dot-listen"></span><span class="mono" style="font-size:10px;">Thu 21:04</span></div>
          <span style="font-size:11px;color:#FCD34D;">Listening</span>
        </div>
        <div class="tray-state">
          <div class="menubar-sim"><span class="tray-dot-speak"><span></span><span></span><span></span></span><span class="mono" style="font-size:10px;">Thu 21:04</span></div>
          <span style="font-size:11px;color:#6EE7B7;">Speaking</span>
        </div>
      </div>
    </div>

    <div class="icon-card col">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <span style="font-size:14px;font-weight:600;">Customizable Orb Themes</span>
        <span class="mono" style="font-size:11px;color:var(--muted);">jarvis.js · 10-dither.js</span>
      </div>
      <div class="theme-grid">
        <div class="th-swatch active">
          ${orbSvg(56, 'amber')}
          <span style="font-size:11.5px;font-weight:600;color:#FCD34D;">Amber Core</span>
        </div>
        <div class="th-swatch">
          ${orbSvg(56, 'mono')}
          <span style="font-size:11.5px;color:var(--sub);">Tactical Mono</span>
        </div>
        <div class="th-swatch">
          ${orbSvg(56, 'emerald')}
          <span style="font-size:11.5px;color:var(--sub);">Signal Emerald</span>
        </div>
      </div>
    </div>
  </div>
</div>
`, `
.split-showcase { display: grid; grid-template-columns: 1.05fr 0.95fr; width: 100%; height: 100%; padding: 34px 38px; gap: 28px; background: var(--bg); }
.left-panel, .right-panel { display: flex; flex-direction: column; }
.eyebrow { font-size: 10.5px; letter-spacing: 0.08em; color: var(--amber); }
.mac-corner {
  flex: 1; margin-top: 18px; border-radius: 14px; border: 1px solid var(--line-strong);
  background: radial-gradient(circle at 80% 80%, rgba(245,158,11,0.12), transparent 45%), #090A0D;
  position: relative; overflow: hidden; padding: 28px;
}
.ghost-app {
  width: 88%; height: 76%; border-radius: 12px; border: 1px solid var(--line);
  background: rgba(18,20,26,0.72); padding: 20px; filter: blur(0.4px);
}
.ghost-line { height: 10px; border-radius: 5px; background: rgba(255,255,255,0.06); margin-bottom: 12px; }
.ghost-box {
  margin-top: 26px; padding: 18px; border-radius: 9px; border: 1px dashed var(--line); background: rgba(255,255,255,0.02);
}
.bubble-tip {
  position: absolute; right: 32px; bottom: 162px; width: 320px; padding: 13px 15px;
  border-radius: 12px; background: rgba(23,26,33,0.96); border: 1px solid var(--amber-line);
  box-shadow: 0 20px 50px rgba(0,0,0,0.6);
}
.float-cluster {
  position: absolute; right: 28px; bottom: 28px; display: flex; align-items: center; gap: 12px;
}
.hud-pill {
  display: flex; align-items: center; gap: 4px; padding: 6px 8px; border-radius: 999px;
  background: rgba(18,20,26,0.95); border: 1px solid var(--line-strong);
  box-shadow: 0 16px 38px rgba(0,0,0,0.65);
}
.hud-btn { display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px; border-radius: 999px; font-size: 11px; color: var(--sub); }
.hud-btn.active { background: var(--amber-soft); color: #FCD34D; border: 1px solid var(--amber-line); }
.orb-circle {
  width: 114px; height: 114px; border-radius: 50%; background: rgba(11,12,15,0.95);
  border: 1px solid var(--amber-line); display: flex; align-items: center; justify-content: center;
  box-shadow: 0 20px 45px rgba(0,0,0,0.75), 0 0 38px rgba(245,158,11,0.25);
}
.icon-card {
  margin-top: 16px; padding: 18px 20px; border-radius: 12px;
  background: var(--side); border: 1px solid var(--line); display: flex; align-items: center; gap: 18px;
}
.icon-card.col { flex-direction: column; align-items: stretch; gap: 0; }
.squircle {
  width: 94px; height: 94px; border-radius: 22px; flex-shrink: 0;
  background: linear-gradient(145deg, #1E222D, #0B0C0F);
  border: 1px solid var(--amber-line); display: flex; align-items: center; justify-content: center;
  box-shadow: 0 14px 32px rgba(0,0,0,0.55);
}
.tray-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
.tray-state { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.menubar-sim {
  width: 100%; height: 34px; border-radius: 7px; background: #1D2028; border: 1px solid var(--line);
  display: flex; align-items: center; justify-content: center; gap: 10px; padding: 0 10px;
}
.tray-dot-ring { width: 14px; height: 14px; border-radius: 50%; border: 2px dotted #E5E7EB; }
.tray-dot-listen { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--amber); box-shadow: 0 0 8px rgba(245,158,11,0.7); }
.tray-dot-speak { display: flex; align-items: center; gap: 2px; height: 14px; }
.tray-dot-speak span { width: 2.5px; height: 11px; border-radius: 2px; background: var(--green); }
.tray-dot-speak span:nth-child(2) { height: 14px; }
.theme-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
.th-swatch {
  padding: 14px; border-radius: 10px; background: var(--card); border: 1px solid var(--line);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
}
.th-swatch.active { border-color: var(--amber-line); background: rgba(245,158,11,0.06); }
`);

// ------------------------------------------------------------
// 07: Private iPhone Companion & Apple CarPlay
// ------------------------------------------------------------
const html07 = page('07 iPhone & Apple CarPlay', `
<div class="mob-studio">
  <div class="studio-hdr">
    <div>
      <div class="mono" style="font-size:10.5px;color:var(--amber);letter-spacing:0.08em;">MOBILE & AUTOMOTIVE EXTENSION</div>
      <h2 style="font-size:21px;font-weight:600;margin-top:4px;">Private iPhone App & Apple CarPlay Hands-Free</h2>
    </div>
    <span class="pill green"><span class="dot green"></span>Tailscale Private Bridge · Zero Public Port</span>
  </div>

  <div class="devices-row">
    <!-- Left: Private iPhone -->
    <div class="iphone-wrap">
      <div class="iphone-bezel">
        <div class="dyn-island">
          ${orbSvg(18, 'amber')}
          <span style="font-size:10px;font-weight:600;color:#FCD34D;">Live</span>
          <div class="mini-wave"><span></span><span class="t"></span><span></span></div>
        </div>

        <div class="ios-head">
          <div>
            <div style="font-size:15px;font-weight:600;">Jarvis Mobile</div>
            <div class="mono" style="font-size:9.5px;color:var(--green);">Connected · Benedikt-Mac</div>
          </div>
          <span class="pill amber">PiP Orb On</span>
        </div>

        <div class="ios-cards">
          <div class="ios-msg">
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;">
              <strong style="color:var(--text);">Elena Rostova · Gmail</strong>
              <span class="mono" style="color:var(--muted);">4m</span>
            </div>
            <div style="font-size:11.5px;color:var(--sub);">Clause 4.2 signed off — reply drafted</div>
          </div>
          <div class="ios-msg">
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px;">
              <strong style="color:var(--text);">Marcus Vance · Slack</strong>
              <span class="mono" style="color:var(--muted);">18m</span>
            </div>
            <div style="font-size:11.5px;color:var(--sub);">Composio localhost & Tailscale check</div>
          </div>
          <div class="ios-voice-reply">
            <div class="mono" style="font-size:9.5px;color:#FCD34D;">JARVIS · GEMINI LIVE</div>
            <div style="font-size:12px;color:var(--text);margin-top:4px;line-height:1.45;">"You have two priority threads and a 14:00 vendor review. Want me to read Elena's draft?"</div>
          </div>
        </div>

        <!-- Floating PiP orb -->
        <div class="ios-pip">${orbSvg(42, 'amber')}</div>

        <div class="ios-mic-bar">
          <span style="color:var(--amber);">${ICONS.mic}</span>
          <span style="font-size:12px;color:var(--sub);">Hold or Action Button to speak</span>
        </div>
      </div>
      <div class="dev-cap">iOS Private Install (TestFlight / Xcode) · Dynamic Island + PiP Floating Orb</div>
    </div>

    <!-- Right: Apple CarPlay -->
    <div class="carplay-wrap">
      <div class="carplay-bezel">
        <div class="cp-dock">
          <div class="mono" style="font-size:11px;font-weight:600;color:var(--text);">21:04</div>
          <div style="font-size:9px;color:var(--green);" class="mono">5G · TS</div>
          <div class="cp-app-ic">${orbSvg(30, 'amber')}</div>
          <div class="cp-app-ic dim">${ICONS.calendar}</div>
          <div class="cp-app-ic dim">${ICONS.msg}</div>
        </div>

        <div class="cp-stage">
          <div class="cp-top">
            <span class="pill amber"><span class="dot amber"></span>CarPlay CallKit Audio Active</span>
            <span class="mono" style="font-size:11px;color:var(--sub);">Tailscale → Mac Sidecar (Gemini Live)</span>
          </div>

          <div class="cp-orb-center">
            <div class="cp-ring">${orbSvg(146, 'amber')}</div>
            <div class="cp-wave">
              <span></span><span></span><span class="m"></span><span class="t"></span><span class="m"></span><span class="t"></span><span></span><span class="m"></span><span></span>
            </div>
            <div class="cp-caption">
              "You have two priority messages from Elena and Marcus, plus your Contract Review at 14:00."
            </div>
          </div>

          <div class="cp-controls">
            <div class="cp-btn">${ICONS.mic} Mute</div>
            <div class="cp-btn amber">${ICONS.inbox} Read Unread Inbox</div>
            <div class="cp-btn">${ICONS.calendar} Today's Schedule</div>
            <div class="cp-btn red">${ICONS.phoneOff} End</div>
          </div>
        </div>
      </div>
      <div class="dev-cap">Apple CarPlay Dashboard · Phase 1 CallKit Voice (Zero Entitlement) → Phase 2 CarPlay Template</div>
    </div>
  </div>
</div>
`, `
.mob-studio { width: 100%; height: 100%; padding: 28px 36px; display: flex; flex-direction: column; background: var(--bg); }
.studio-hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 22px; }
.devices-row { flex: 1; display: grid; grid-template-columns: 360px 1fr; gap: 34px; align-items: center; }
.iphone-wrap, .carplay-wrap { display: flex; flex-direction: column; align-items: center; height: 100%; justify-content: center; }
.dev-cap { font-size: 11.5px; color: var(--muted); margin-top: 12px; font-family: var(--mono); text-align: center; }
.iphone-bezel {
  width: 318px; height: 640px; border-radius: 44px; background: #0E1015;
  border: 6px solid #232734; box-shadow: 0 28px 70px rgba(0,0,0,0.75);
  padding: 14px 16px 18px; display: flex; flex-direction: column; position: relative;
}
.dyn-island {
  align-self: center; width: 142px; height: 30px; border-radius: 999px; background: #050507;
  border: 1px solid rgba(245,158,11,0.3); display: flex; align-items: center; justify-content: space-between; padding: 0 10px;
}
.mini-wave { display: flex; align-items: center; gap: 2px; height: 12px; }
.mini-wave span { width: 2px; height: 5px; background: var(--amber); border-radius: 2px; }
.mini-wave span.t { height: 11px; }
.ios-head { display: flex; justify-content: space-between; align-items: center; margin-top: 18px; padding-bottom: 12px; border-bottom: 1px solid var(--line); }
.ios-cards { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
.ios-msg { padding: 11px 12px; border-radius: 11px; background: var(--card); border: 1px solid var(--line); }
.ios-voice-reply { padding: 12px; border-radius: 12px; background: rgba(245,158,11,0.08); border: 1px solid var(--amber-line); }
.ios-pip {
  position: absolute; right: 16px; bottom: 78px; width: 54px; height: 54px; border-radius: 50%;
  background: #0B0C0F; border: 1px solid var(--amber-line); display: flex; align-items: center; justify-content: center;
  box-shadow: 0 10px 26px rgba(0,0,0,0.7);
}
.ios-mic-bar {
  margin-top: auto; padding: 11px 14px; border-radius: 999px; background: var(--card);
  border: 1px solid var(--line-strong); display: flex; align-items: center; gap: 9px;
}
.carplay-bezel {
  width: 100%; height: 540px; border-radius: 24px; background: #0B0C0F;
  border: 6px solid #202430; box-shadow: 0 28px 70px rgba(0,0,0,0.75);
  display: flex; overflow: hidden;
}
.cp-dock {
  width: 78px; background: #08090C; border-right: 1px solid var(--line);
  padding: 18px 0; display: flex; flex-direction: column; align-items: center; gap: 14px;
}
.cp-app-ic {
  width: 44px; height: 44px; border-radius: 12px; background: var(--card); border: 1px solid var(--amber-line);
  display: flex; align-items: center; justify-content: center;
}
.cp-app-ic.dim { border-color: var(--line); color: var(--sub); }
.cp-stage { flex: 1; background: radial-gradient(circle at 50% 42%, rgba(245,158,11,0.11), transparent 55%), #0E1015; padding: 20px 28px; display: flex; flex-direction: column; justify-content: space-between; }
.cp-top { display: flex; justify-content: space-between; align-items: center; }
.cp-orb-center { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.cp-ring {
  width: 162px; height: 162px; border-radius: 50%; background: rgba(11,12,15,0.85);
  border: 1px solid var(--amber-line); display: flex; align-items: center; justify-content: center;
  box-shadow: 0 0 50px rgba(245,158,11,0.2);
}
.cp-wave { display: flex; align-items: center; gap: 4px; height: 22px; }
.cp-wave span { width: 3.5px; height: 8px; border-radius: 2px; background: var(--amber); }
.cp-wave span.m { height: 15px; }
.cp-wave span.t { height: 22px; }
.cp-caption { font-size: 16px; color: var(--text); text-align: center; max-width: 600px; line-height: 1.45; font-weight: 500; }
.cp-controls { display: grid; grid-template-columns: 1fr 1.4fr 1.3fr 0.9fr; gap: 12px; }
.cp-btn {
  height: 52px; border-radius: 12px; background: var(--card); border: 1px solid var(--line-strong);
  display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 13.5px; font-weight: 600; color: var(--text);
}
.cp-btn.amber { background: var(--amber-soft); border-color: var(--amber-line); color: #FCD34D; }
.cp-btn.red { background: var(--red-soft); border-color: rgba(239,68,68,0.4); color: #FCA5A5; }
`);

const files = [
  ['01-desktop-shell.html', html01],
  ['02-unified-inbox.html', html02],
  ['03-composio-hub.html', html03],
  ['04-agent-chat.html', html04],
  ['05-calendar-view.html', html05],
  ['06-floating-orb.html', html06],
  ['07-iphone-carplay.html', html07],
];

for (const [name, content] of files) {
  fs.writeFileSync(path.join(OUT, name), content);
  console.log('wrote', name);
}
