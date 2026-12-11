import fs from 'node:fs';
import path from 'node:path';

const OUT = path.dirname(new URL(import.meta.url).pathname);

function orbSvg(size = 84, mode = 'amber') {
  const colors = mode === 'mono'
    ? { core: '#FFFFFF', mid: '#A1A1AA', dim: '#3F3F46', glow: 'rgba(255,255,255,0.18)' }
    : { core: '#FBBF24', mid: '#F59E0B', dim: '#92400E', glow: 'rgba(245,158,11,0.32)' };
  const dots = [];
  const cx = 50, cy = 50, R = 36, n = 145;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const px = cx + x * R, py = cy + y * R;
    if (z < -0.25) {
      dots.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="1.15" fill="${colors.dim}" opacity="0.45"/>`);
    } else {
      const lit = Math.max(0, Math.min(1, -x * 0.35 - y * 0.45 + z * 0.72 + 0.35));
      const rad = (1.2 + lit * 0.95).toFixed(2);
      const fill = lit > 0.7 ? colors.core : lit > 0.35 ? colors.mid : colors.dim;
      const op = (0.45 + lit * 0.55).toFixed(2);
      dots.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${rad}" fill="${fill}" opacity="${op}"/>`);
    }
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 0 ${Math.round(size * 0.18)}px ${colors.glow});">
    <circle cx="50" cy="50" r="42" stroke="${colors.mid}" stroke-opacity="0.22" stroke-width="0.8" stroke-dasharray="3 4"/>
    ${dots.join('')}
    <circle cx="50" cy="50" r="7.5" fill="${colors.core}" opacity="0.9"/>
  </svg>`;
}

const IC = {
  inbox: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>`,
  bot: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>`,
  cal: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`,
  act: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
  plug: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>`,
  brain: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/></svg>`,
  gear: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09c-.74-.02-1.25.4-1.51 1Z"/></svg>`,
  search: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  hop: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>`,
  mic: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`,
  eye: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  pen: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>`,
  check: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  arrow: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
  slack: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="3" height="8" x="13" y="2" rx="1.5"/><path d="M19 8.5V10h1.5A1.5 1.5 0 1 0 19 8.5"/><rect width="3" height="8" x="8" y="14" rx="1.5"/><path d="M5 15.5V14H3.5A1.5 1.5 0 1 0 5 15.5"/><rect width="8" height="3" x="14" y="13" rx="1.5"/><path d="M15.5 19H14v1.5a1.5 1.5 0 1 0 1.5-1.5"/><rect width="8" height="3" x="2" y="8" rx="1.5"/><path d="M8.5 5H10V3.5A1.5 1.5 0 1 0 8.5 5"/></svg>`,
  mail: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,
  msg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  git: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/></svg>`,
  video: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m22 8-6 4 6 4V8Z"/><rect width="14" height="12" x="2" y="6" rx="2" ry="2"/></svg>`,
  plus: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>`,
};

// Vercel Geist shared CSS base (weight capped at 600, shadow-as-border, strict radii)
const GEIST_BASE = `
@font-face { font-family: "Martian Mono"; src: url("../assets/fonts/martian-mono.woff2") format("woff2"); font-weight: 100 600; }
:root {
  --sans: "Geist", -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif;
  --mono: "Martian Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --blue: #0070F3;
  --green: #10B981;
  --amber: #F59E0B;
}
* { box-sizing: border-box; margin: 0; padding: 0; font-weight: inherit; }
html, body {
  width: 1440px; height: 860px; overflow: hidden;
  font-family: var(--sans); font-weight: 400;
  font-feature-settings: "liga" 1, "calt" 1;
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, strong, .semi { font-weight: 600; }
.med { font-weight: 500; }
.mono { font-family: var(--mono); }
.kbd {
  font-family: var(--mono); font-size: 10px; padding: 2px 6px; border-radius: 4px;
}
.dot { width: 7px; height: 7px; border-radius: 9999px; display: inline-block; flex-shrink: 0; }
.dot.green { background: var(--green); }
.dot.blue { background: var(--blue); }
.dot.amber { background: var(--amber); }
.dot.muted { background: #71717A; }
.lights { display: flex; gap: 7px; align-items: center; }
.lights span { width: 11px; height: 11px; border-radius: 9999px; display: block; }
.lights .r { background: #FF5F56; }
.lights .y { background: #FFBD2E; }
.lights .g { background: #27C93F; }
`;

function wrap(title, body, css) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>${GEIST_BASE}\n${css}</style></head>
<body>${body}</body></html>`;
}

// ------------------------------------------------------------------
// V1: Geist Obsidian (Dark 3-Pane Workspace + Categories + Weekly Fitness)
// ------------------------------------------------------------------
const v1 = wrap('V1 · Geist Obsidian', `
<div class="frame">
  <header class="top">
    <div class="top-l">
      <div class="lights"><span class="r"></span><span class="y"></span><span class="g"></span></div>
      <span class="crumb"><span class="semi" style="color:#EDEDED;">Jarvis</span> <span style="color:#52525B;">/</span> Inbox &amp; Life OS</span>
    </div>
    <div class="cmd-box">
      <span style="display:flex;align-items:center;gap:8px;">${IC.search} Search messages, calendar events, fitness logs, or notes...</span>
      <span class="kbd">⌘K</span>
    </div>
    <div class="top-r">
      <span class="badge"><span class="dot green"></span>4 Apps Connected</span>
      <span class="badge"><span class="dot blue"></span>Gemini Live Ready</span>
    </div>
  </header>

  <div class="body">
    <aside class="rail">
      <div class="rail-orb">${orbSvg(24, 'amber')}</div>
      <div class="r-ic on">${IC.inbox}</div>
      <div class="r-ic">${IC.bot}</div>
      <div class="r-ic">${IC.cal}</div>
      <div class="r-ic">${IC.act}</div>
      <div class="r-ic">${IC.plug}</div>
      <div class="r-ic">${IC.brain}</div>
      <div class="r-ic" style="margin-top:auto;">${IC.gear}</div>
    </aside>

    <aside class="side">
      <div class="sec-t"><span>INBOX SOURCES</span><span class="mono">12</span></div>
      <div class="nav-row on"><span>${IC.inbox} All Unread</span><span class="mono n-cnt">12</span></div>
      <div class="nav-row"><span>${IC.slack} Slack</span><span class="mono n-cnt">4</span></div>
      <div class="nav-row"><span>${IC.mail} Gmail</span><span class="mono n-cnt">5</span></div>
      <div class="nav-row"><span>${IC.msg} WhatsApp</span><span class="mono n-cnt">2</span></div>
      <div class="nav-row"><span>${IC.git} GitHub</span><span class="mono n-cnt">1</span></div>

      <div class="sec-t" style="margin-top:16px;"><span>CATEGORIES</span><span class="mono">6</span></div>
      <div class="nav-row"><span>${IC.cal} Calendar</span><span class="mono n-cnt">3 today</span></div>
      <div class="nav-row"><span>${IC.act} Fitness · Week 49</span><span class="mono n-cnt" style="color:#10B981;">4/5</span></div>
      <div class="nav-row"><span><span class="dot muted"></span> Health &amp; Sleep</span><span class="mono n-cnt">84%</span></div>
      <div class="nav-row"><span><span class="dot muted"></span> Projects</span><span class="mono n-cnt">5</span></div>
      <div class="nav-row"><span>${IC.brain} Second Brain</span><span class="mono n-cnt">148</span></div>

      <div class="sec-t" style="margin-top:16px;"><span>PARALLEL SUBAGENTS</span><span class="mono" style="color:#0070F3;">2</span></div>
      <div class="sub-pill"><span class="dot blue"></span><div><div class="med" style="font-size:12px;color:#EDEDED;">Triage Scout</div><div style="font-size:10.5px;color:#888;">Checking #product-eng</div></div></div>
      <div class="sub-pill"><span class="dot green"></span><div><div class="med" style="font-size:12px;color:#EDEDED;">Fitness Sync</div><div style="font-size:10.5px;color:#888;">Updated week-49.md</div></div></div>
    </aside>

    <main class="center">
      <div class="c-head">
        <div>
          <div style="display:flex;align-items:center;gap:9px;">
            <h1 style="font-size:16px;letter-spacing:-0.02em;">#product-eng</h1>
            <span class="badge">Slack</span>
          </div>
          <div style="font-size:12px;color:#888;margin-top:3px;">Marcus Vance, Elena Rostova · 4 unread</div>
        </div>
        <div style="display:flex;gap:8px;">
          <span class="btn">Summarize</span>
          <span class="btn">Connect Apps</span>
        </div>
      </div>

      <div class="stream">
        <div class="msg">
          <div class="av">MV</div>
          <div>
            <div class="m-top"><span class="semi">Marcus Vance</span><span class="mono m-t">09:42</span></div>
            <p class="m-p">Voice router RC2 is tagged. Before Thursday's sync, can you confirm local Keychain storage for connected accounts and whether CarPlay audio stays routed over Tailscale?</p>
          </div>
        </div>

        <div class="msg">
          <div class="av">ER</div>
          <div>
            <div class="m-top"><span class="semi">Elena Rostova</span><span class="mono m-t">09:48</span></div>
            <p class="m-p">Uploaded vendor SLA redlines in Gmail. Let's keep the 14:00 review if your afternoon workout doesn't collide.</p>
          </div>
        </div>

        <div class="ai-box">
          <div class="ai-top">
            <div style="display:flex;align-items:center;gap:8px;">
              ${orbSvg(18, 'amber')}
              <span class="semi" style="font-size:12.5px;">Jarvis Draft Reply</span>
              <span class="mono" style="font-size:10px;color:#888;">_context/q4-roadmap.md</span>
            </div>
            <span class="badge"><span class="dot green"></span>Ready to send via Slack</span>
          </div>
          <div class="draft">
            Confirmed — all tokens remain in macOS Keychain, CarPlay routes privately over Tailscale MagicDNS, and Thursday 14:00 is clear (moved strength training to Friday 08:30).
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
            <span class="btn">Edit</span>
            <span class="btn primary">Approve &amp; Send</span>
          </div>
        </div>
      </div>

      <div class="composer">
        <div class="wave"><span></span><span class="t"></span><span></span><span class="t"></span><span></span></div>
        <span style="flex:1;font-size:12.5px;color:#71717A;">Ask Jarvis or reply to #product-eng (⌃⌥ to speak)...</span>
        <span class="kbd">⌘↵</span>
      </div>
    </main>

    <aside class="insp">
      <div class="sec-t" style="padding:0 0 8px;"><span>WEEKLY FITNESS · W49</span><span class="mono" style="color:#10B981;">4 / 5</span></div>
      <div class="card">
        <div class="wk-days">
          ${[['M',true],['T',true],['W',true],['T',true],['F',false],['S',false],['S',false]].map(([d,ok],i)=>`
            <div class="wk-d ${ok?'ok':i===4?'next':''}">
              <span class="mono">${d}</span>
              <span class="wk-dot"></span>
            </div>
          `).join('')}
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:11.5px;color:#888;">
          <span>Run: <span style="color:#EDEDED;" class="mono">28.4 km</span></span>
          <span>Next: <span style="color:#EDEDED;">Fri 08:30</span></span>
        </div>
      </div>

      <div class="sec-t" style="padding:16px 0 8px;"><span>TODAY'S SCHEDULE</span><span class="mono">2</span></div>
      <div class="card" style="margin-bottom:8px;">
        <div class="mono" style="font-size:10px;color:#0070F3;">10:00 – 11:00</div>
        <div class="med" style="font-size:12.5px;margin-top:3px;">Product Architecture Sync</div>
        <div style="font-size:11px;color:#888;margin-top:4px;">Hop ready · Meet + 2 notes</div>
      </div>
      <div class="card" style="margin-bottom:8px;">
        <div class="mono" style="font-size:10px;color:#888;">14:00 – 15:00</div>
        <div class="med" style="font-size:12.5px;margin-top:3px;">Vendor Contract Review</div>
      </div>

      <div class="sec-t" style="padding:12px 0 8px;"><span>SECOND BRAIN</span></div>
      <div class="card">
        <div class="mono" style="font-size:10.5px;color:#EDEDED;">_context/q4-roadmap.md</div>
        <div style="font-size:11.5px;color:#888;margin-top:4px;line-height:1.45;">Zero external relay; Keychain credentials only.</div>
      </div>
    </aside>
  </div>

  <div class="float-orb">
    <span class="hud-pill">${IC.mic} Talk · ⌃⌥</span>
    <div class="orb-wrap">${orbSvg(68, 'amber')}</div>
  </div>
</div>
`, `
body { background: #000000; color: #EDEDED; padding: 18px 22px 24px; }
.frame {
  width: 100%; height: 100%; background: #0A0A0A; border-radius: 12px;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.12), 0 30px 90px rgba(0,0,0,0.85);
  display: flex; flex-direction: column; overflow: hidden; position: relative;
}
.top {
  height: 46px; background: #000000; box-shadow: 0 1px 0 rgba(255,255,255,0.09);
  display: flex; align-items: center; justify-content: space-between; padding: 0 16px; flex-shrink: 0;
}
.top-l, .top-r { display: flex; align-items: center; gap: 12px; }
.crumb { font-size: 12px; color: #888; display: flex; align-items: center; gap: 6px; }
.cmd-box {
  width: 400px; height: 28px; border-radius: 6px; background: #111111;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.1); padding: 0 10px;
  display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #71717A;
}
.kbd { background: #171717; color: #A1A1AA; box-shadow: 0 0 0 1px rgba(255,255,255,0.1); }
.badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 9999px;
  background: #111111; box-shadow: 0 0 0 1px rgba(255,255,255,0.11); font-size: 11px; color: #A1A1AA;
}
.body { flex: 1; display: flex; min-height: 0; }
.rail {
  width: 52px; background: #000000; box-shadow: 1px 0 0 rgba(255,255,255,0.08);
  display: flex; flex-direction: column; align-items: center; padding: 12px 0; gap: 8px; flex-shrink: 0;
}
.rail-orb {
  width: 32px; height: 32px; border-radius: 8px; background: #111111;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: center; margin-bottom: 6px;
}
.r-ic {
  width: 34px; height: 34px; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #71717A;
}
.r-ic.on { background: #171717; color: #FFFFFF; box-shadow: 0 0 0 1px rgba(255,255,255,0.14); }
.side {
  width: 236px; background: #0A0A0A; box-shadow: 1px 0 0 rgba(255,255,255,0.08);
  padding: 14px 12px; display: flex; flex-direction: column; flex-shrink: 0;
}
.sec-t {
  display: flex; justify-content: space-between; font-size: 10px; letter-spacing: 0.08em;
  color: #71717A; padding: 0 8px 6px;
}
.nav-row {
  display: flex; justify-content: space-between; align-items: center; padding: 6px 9px;
  border-radius: 6px; font-size: 12.5px; color: #A1A1AA; margin-bottom: 1px;
}
.nav-row > span:first-child { display: flex; align-items: center; gap: 8px; }
.nav-row.on { background: #171717; color: #FFFFFF; font-weight: 500; }
.n-cnt { font-size: 10.5px; color: #71717A; }
.sub-pill {
  display: flex; align-items: center; gap: 9px; padding: 8px 9px; border-radius: 8px;
  background: #111111; box-shadow: 0 0 0 1px rgba(255,255,255,0.09); margin-bottom: 6px;
}
.center { flex: 1; background: #0A0A0A; display: flex; flex-direction: column; min-width: 0; }
.c-head {
  padding: 14px 24px; box-shadow: 0 1px 0 rgba(255,255,255,0.08);
  display: flex; justify-content: space-between; align-items: center;
}
.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 6px;
  font-size: 12px; font-weight: 500; background: #111111; color: #EDEDED;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.14);
}
.btn.primary { background: #FFFFFF; color: #000000; box-shadow: none; font-weight: 600; }
.stream { flex: 1; padding: 20px 26px; display: flex; flex-direction: column; gap: 18px; }
.msg { display: flex; gap: 12px; }
.av {
  width: 28px; height: 28px; border-radius: 6px; background: #171717;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600; flex-shrink: 0;
}
.m-top { display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin-bottom: 3px; }
.m-t { font-size: 10.5px; color: #71717A; }
.m-p { font-size: 13px; line-height: 1.55; color: #D4D4D8; }
.ai-box {
  padding: 16px; border-radius: 10px; background: #111111;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.12);
}
.ai-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.draft {
  padding: 11px 13px; border-radius: 6px; background: #000000;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.09); font-size: 12.5px; line-height: 1.55; color: #EDEDED;
}
.composer {
  margin: 0 24px 18px; padding: 10px 14px; border-radius: 8px; background: #111111;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.13); display: flex; align-items: center; gap: 11px;
}
.wave { display: flex; align-items: center; gap: 2.5px; height: 15px; }
.wave span { width: 2px; height: 6px; border-radius: 2px; background: #FFFFFF; }
.wave span.t { height: 14px; }
.insp {
  width: 268px; background: #000000; box-shadow: -1px 0 0 rgba(255,255,255,0.08);
  padding: 16px 14px; flex-shrink: 0;
}
.card {
  padding: 12px; border-radius: 10px; background: #0A0A0A;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.1);
}
.wk-days { display: grid; grid-template-columns: repeat(7, 1fr); gap: 5px; }
.wk-d {
  display: flex; flex-direction: column; align-items: center; gap: 5px;
  padding: 6px 0; border-radius: 6px; background: #111111; font-size: 10px; color: #71717A;
}
.wk-dot { width: 6px; height: 6px; border-radius: 9999px; background: #27272A; }
.wk-d.ok .wk-dot { background: #10B981; }
.wk-d.ok { color: #EDEDED; }
.wk-d.next .wk-dot { background: #0070F3; }
.float-orb {
  position: absolute; right: 16px; bottom: 14px; display: flex; align-items: center; gap: 10px;
}
.hud-pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px; border-radius: 9999px;
  background: rgba(17,17,17,0.95); box-shadow: 0 0 0 1px rgba(255,255,255,0.16), 0 12px 30px rgba(0,0,0,0.8);
  font-size: 11px; color: #EDEDED;
}
.orb-wrap {
  width: 74px; height: 74px; border-radius: 9999px; background: #000000;
  box-shadow: 0 0 0 1px rgba(245,158,11,0.38), 0 14px 34px rgba(0,0,0,0.9);
  display: flex; align-items: center; justify-content: center;
}
`);

// ------------------------------------------------------------------
// V2: Geist Paper (Light Editorial Precision + Calendar Event Opened with Hop Field)
// ------------------------------------------------------------------
const days2 = ['Mon 7', 'Tue 8', 'Wed 9', 'Thu 10', 'Fri 11'];
const hrs2 = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'];

const v2 = wrap('V2 · Geist Paper Calendar + Hop', `
<div class="frame">
  <header class="top">
    <div class="top-l">
      <div class="lights"><span class="r"></span><span class="y"></span><span class="g"></span></div>
      <span class="crumb"><span class="semi" style="color:#171717;">Jarvis</span> <span style="color:#A1A1AA;">/</span> Calendar &amp; Event Hop</span>
    </div>
    <div class="cmd-box">
      <span style="display:flex;align-items:center;gap:8px;">${IC.search} Jump to event, Hop target, or category...</span>
      <span class="kbd">⌘K</span>
    </div>
    <div class="top-r">
      <span class="badge"><span class="dot green"></span>Google + Apple Sync</span>
      <span class="btn primary" style="padding:5px 11px;">${IC.plus} New Event</span>
    </div>
  </header>

  <div class="body">
    <aside class="rail">
      <div class="rail-orb">${orbSvg(24, 'amber')}</div>
      <div class="r-ic">${IC.inbox}</div>
      <div class="r-ic">${IC.bot}</div>
      <div class="r-ic on">${IC.cal}</div>
      <div class="r-ic">${IC.act}</div>
      <div class="r-ic">${IC.plug}</div>
      <div class="r-ic">${IC.brain}</div>
      <div class="r-ic" style="margin-top:auto;">${IC.gear}</div>
    </aside>

    <main class="cal-main">
      <div class="cal-top">
        <div style="display:flex;align-items:center;gap:14px;">
          <h1 style="font-size:20px;letter-spacing:-0.03em;">December 2026</h1>
          <div class="seg">
            <span class="s-it">Day</span>
            <span class="s-it on">Week</span>
            <span class="s-it">Agenda</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="badge"><span class="dot blue"></span>Work</span>
          <span class="badge"><span class="dot green"></span>Fitness (4/5)</span>
          <span class="badge"><span class="dot muted"></span>Personal</span>
        </div>
      </div>

      <div class="grid-box">
        <div class="dh-row">
          <div></div>
          ${days2.map((d, i) => `<div class="dh ${i === 1 ? 'sel' : ''}">${d}</div>`).join('')}
        </div>
        <div class="tg">
          <div class="t-col">${hrs2.map((h) => `<div class="tl mono">${h}</div>`).join('')}</div>
          <div class="cols">
            ${days2.map((_, i) => `<div class="dcol ${i === 1 ? 'selcol' : ''}"></div>`).join('')}
            <div class="ev" style="left:calc(0% + 6px);width:calc(20% - 12px);top:38px;height:66px;">
              <div class="mono et">09:30 – 10:30</div>
              <div class="en">Weekly Standup</div>
            </div>
            <div class="ev selected" style="left:calc(20% + 6px);width:calc(20% - 12px);top:74px;height:80px;">
              <div class="mono et" style="color:#0070F3;">10:00 – 11:00 · OPEN</div>
              <div class="en">Product Architecture Sync</div>
              <div class="es">Hop: Meet · 2 notes</div>
            </div>
            <div class="ev fit" style="left:calc(20% + 6px);width:calc(20% - 12px);top:396px;height:62px;">
              <div class="mono et" style="color:#10B981;">16:30 · FITNESS</div>
              <div class="en">Zone 2 Run · 8.2 km</div>
            </div>
            <div class="ev" style="left:calc(40% + 6px);width:calc(20% - 12px);top:210px;height:70px;">
              <div class="mono et">12:00 – 13:00</div>
              <div class="en">Deep Work: Sidecar</div>
            </div>
            <div class="ev" style="left:calc(60% + 6px);width:calc(20% - 12px);top:330px;height:76px;">
              <div class="mono et">14:00 – 15:00</div>
              <div class="en">Vendor Contract Review</div>
              <div class="es">Elena Rostova</div>
            </div>
            <div class="ev fit" style="left:calc(80% + 6px);width:calc(20% - 12px);top:22px;height:62px;">
              <div class="mono et" style="color:#0070F3;">08:30 · PLANNED</div>
              <div class="en">Lower Strength · 50m</div>
            </div>
            <div class="now-line" style="top:140px;"><span class="now-dot"></span></div>
          </div>
        </div>
      </div>
    </main>

    <!-- Opened Event Drawer with prominent Hop Field -->
    <aside class="drawer">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="mono" style="font-size:10px;color:#0070F3;letter-spacing:0.08em;">OPENED EVENT</span>
        <span class="badge">Tue Dec 8 · 10:00–11:00</span>
      </div>
      <h2 style="font-size:18px;letter-spacing:-0.025em;margin-top:8px;">Product Architecture Sync</h2>
      <div style="font-size:12px;color:#666;margin-top:4px;">Marcus Vance, Elena Rostova, David Park</div>

      <!-- HOP FIELD -->
      <div class="hop-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span class="semi" style="font-size:12px;display:flex;align-items:center;gap:6px;">${IC.hop} Hop Field</span>
          <span class="kbd" style="background:#FFF;color:#666;">H</span>
        </div>
        <div class="hop-input">
          <span style="font-size:12px;color:#666;">Hop to Meet, linked thread, or new slot...</span>
          <span style="color:#0070F3;">${IC.arrow}</span>
        </div>
        <div class="btn primary" style="width:100%;margin-top:9px;justify-content:center;">
          ${IC.video} Hop In · Google Meet
        </div>

        <div class="mono" style="font-size:10px;color:#666;margin-top:12px;margin-bottom:6px;">HOP TO CONTEXT</div>
        <div class="hop-chips">
          <span class="h-chip">${IC.slack} #product-eng</span>
          <span class="h-chip">${IC.mail} Elena Gmail</span>
          <span class="h-chip">${IC.brain} architecture.md</span>
        </div>

        <div class="mono" style="font-size:10px;color:#666;margin-top:12px;margin-bottom:6px;">QUICK HOP TIME</div>
        <div class="hop-chips">
          <span class="h-chip">+15m</span>
          <span class="h-chip">+30m</span>
          <span class="h-chip">Tomorrow 10:00</span>
          <span class="h-chip">Next Free</span>
        </div>
      </div>

      <div class="prep-box">
        <div class="mono" style="font-size:10px;color:#666;margin-bottom:6px;">SECOND BRAIN BRIEF</div>
        <ul style="padding-left:15px;font-size:12px;line-height:1.55;color:#171717;">
          <li>Sidecar runs on bundled Node 24 for live voice stability.</li>
          <li>All third-party actions route through safety confirmation gates.</li>
        </ul>
      </div>

      <div class="ask-foot">
        <span style="font-size:12px;color:#666;">Ask Jarvis about this event...</span>
        ${orbSvg(20, 'amber')}
      </div>
    </aside>
  </div>
</div>
`, `
body { background: #FAFAFA; color: #171717; padding: 18px 22px; }
.frame {
  width: 100%; height: 100%; background: #FFFFFF; border-radius: 12px;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.09), 0 24px 60px rgba(0,0,0,0.08);
  display: flex; flex-direction: column; overflow: hidden;
}
.top {
  height: 46px; background: #FFFFFF; box-shadow: 0 1px 0 rgba(0,0,0,0.08);
  display: flex; align-items: center; justify-content: space-between; padding: 0 16px; flex-shrink: 0;
}
.top-l, .top-r { display: flex; align-items: center; gap: 12px; }
.crumb { font-size: 12px; color: #666; display: flex; align-items: center; gap: 6px; }
.cmd-box {
  width: 390px; height: 28px; border-radius: 6px; background: #FAFAFA;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.08); padding: 0 10px;
  display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #71717A;
}
.kbd { background: #FFFFFF; color: #666; box-shadow: 0 0 0 1px rgba(0,0,0,0.1); }
.badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 9999px;
  background: #FAFAFA; box-shadow: 0 0 0 1px rgba(0,0,0,0.09); font-size: 11px; color: #52525B;
}
.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 6px;
  font-size: 12px; font-weight: 500; background: #FFFFFF; color: #171717;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.12);
}
.btn.primary { background: #000000; color: #FFFFFF; box-shadow: none; font-weight: 600; }
.body { flex: 1; display: flex; min-height: 0; }
.rail {
  width: 52px; background: #FAFAFA; box-shadow: 1px 0 0 rgba(0,0,0,0.08);
  display: flex; flex-direction: column; align-items: center; padding: 12px 0; gap: 8px; flex-shrink: 0;
}
.rail-orb {
  width: 32px; height: 32px; border-radius: 8px; background: #171717;
  display: flex; align-items: center; justify-content: center; margin-bottom: 6px;
}
.r-ic { width: 34px; height: 34px; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #71717A; }
.r-ic.on { background: #FFFFFF; color: #000000; box-shadow: 0 0 0 1px rgba(0,0,0,0.1); }
.cal-main { flex: 1; display: flex; flex-direction: column; background: #FFFFFF; min-width: 0; }
.cal-top {
  padding: 16px 24px; box-shadow: 0 1px 0 rgba(0,0,0,0.07);
  display: flex; justify-content: space-between; align-items: center;
}
.seg { display: inline-flex; background: #F5F5F5; padding: 2px; border-radius: 6px; box-shadow: 0 0 0 1px rgba(0,0,0,0.06); }
.s-it { font-size: 11.5px; padding: 4px 10px; border-radius: 5px; color: #666; }
.s-it.on { background: #FFFFFF; color: #171717; font-weight: 500; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
.grid-box { flex: 1; display: flex; flex-direction: column; padding: 12px 20px 18px; }
.dh-row { display: grid; grid-template-columns: 56px repeat(5, 1fr); margin-bottom: 8px; }
.dh { text-align: center; font-size: 12px; color: #666; padding: 5px 0; }
.dh.sel { color: #0070F3; font-weight: 600; }
.tg { flex: 1; display: flex; border-radius: 10px; box-shadow: 0 0 0 1px rgba(0,0,0,0.08); overflow: hidden; background: #FAFAFA; }
.t-col { width: 56px; box-shadow: 1px 0 0 rgba(0,0,0,0.07); display: flex; flex-direction: column; justify-content: space-between; padding: 12px 0; background: #FFFFFF; }
.tl { font-size: 10px; color: #71717A; text-align: center; }
.cols { flex: 1; display: grid; grid-template-columns: repeat(5, 1fr); position: relative; background: repeating-linear-gradient(to bottom, transparent 0, transparent 67px, rgba(0,0,0,0.045) 68px); }
.dcol { box-shadow: 1px 0 0 rgba(0,0,0,0.06); height: 100%; }
.dcol.selcol { background: rgba(0,112,243,0.025); }
.ev {
  position: absolute; border-radius: 8px; padding: 8px 10px; background: #FFFFFF; z-index: 3;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.1); display: flex; flex-direction: column; justify-content: center;
}
.ev.selected { box-shadow: 0 0 0 1.5px #0070F3, 0 8px 20px rgba(0,112,243,0.08); }
.ev.fit { background: #F7FEE7; box-shadow: 0 0 0 1px rgba(16,185,129,0.35); }
.et { font-size: 9.5px; color: #666; }
.en { font-size: 12px; font-weight: 600; color: #171717; margin-top: 2px; }
.es { font-size: 10.5px; color: #666; margin-top: 2px; }
.now-line { position: absolute; left: 0; right: 0; height: 1px; background: #0070F3; z-index: 1; }
.now-dot { position: absolute; left: 20%; top: -3.5px; width: 8px; height: 8px; border-radius: 9999px; background: #0070F3; }
.drawer {
  width: 348px; background: #FAFAFA; box-shadow: -1px 0 0 rgba(0,0,0,0.08);
  padding: 20px; display: flex; flex-direction: column; flex-shrink: 0;
}
.hop-card {
  margin-top: 16px; padding: 14px; border-radius: 10px; background: #FFFFFF;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.1);
}
.hop-input {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 10px; border-radius: 6px; background: #FAFAFA; box-shadow: 0 0 0 1px rgba(0,112,243,0.45);
}
.hop-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.h-chip {
  display: inline-flex; align-items: center; gap: 5px; font-size: 11px; padding: 4px 8px;
  border-radius: 6px; background: #FAFAFA; box-shadow: 0 0 0 1px rgba(0,0,0,0.09); color: #171717;
}
.prep-box {
  margin-top: 14px; padding: 14px; border-radius: 10px; background: #FFFFFF;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.08);
}
.ask-foot {
  margin-top: auto; padding: 10px 12px; border-radius: 8px; background: #FFFFFF;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.1); display: flex; justify-content: space-between; align-items: center;
}
`);

// ------------------------------------------------------------------
// V3: Geist Tactical Cockpit (Dark High-Density Weekly Fitness + Agent + Parallel Subagent)
// ------------------------------------------------------------------
const weekFit = [
  { d: 'Mon', act: 'Upper Strength', metric: '52m · 14 sets', st: 'done' },
  { d: 'Tue', act: 'Zone 2 Run', metric: '8.2 km · 44m', st: 'done' },
  { d: 'Wed', act: 'Mobility Flow', metric: '28m · Core', st: 'done' },
  { d: 'Thu', act: 'Intervals', metric: '6.4 km · 33m', st: 'done' },
  { d: 'Fri', act: 'Lower Strength', metric: '08:30 · 50m', st: 'next' },
  { d: 'Sat', act: 'Long Run', metric: '14.0 km goal', st: 'plan' },
  { d: 'Sun', act: 'Recovery Walk', metric: 'Rest day', st: 'plan' },
];

const v3 = wrap('V3 · Geist Tactical Cockpit', `
<div class="frame">
  <header class="top">
    <div style="display:flex;align-items:center;gap:12px;">
      <div class="lights"><span class="r"></span><span class="y"></span><span class="g"></span></div>
      <span style="font-size:12px;color:#888;"><span class="semi" style="color:#EDEDED;">Jarvis</span> / Fitness &amp; Agent Cockpit</span>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <span class="badge"><span class="dot green"></span>_context/fitness/week-49.md</span>
      <span class="badge"><span class="dot blue"></span>Gemini 2.5 Pro · Live</span>
    </div>
  </header>

  <div class="body">
    <aside class="rail">
      <div class="rail-orb">${orbSvg(24, 'amber')}</div>
      <div class="r-ic">${IC.inbox}</div>
      <div class="r-ic on">${IC.bot}</div>
      <div class="r-ic">${IC.cal}</div>
      <div class="r-ic on-sub">${IC.act}</div>
      <div class="r-ic">${IC.plug}</div>
      <div class="r-ic">${IC.brain}</div>
      <div class="r-ic" style="margin-top:auto;">${IC.gear}</div>
    </aside>

    <main class="cockpit">
      <!-- Top: Weekly Fitness Tracker -->
      <section class="fit-sec">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:12px;">
          <div>
            <div class="mono" style="font-size:10px;color:#888;letter-spacing:0.08em;">CATEGORY · WEEKLY FITNESS TRACKING</div>
            <h1 style="font-size:19px;letter-spacing:-0.025em;margin-top:2px;">Week 49 · Dec 7 – Dec 13</h1>
          </div>
          <div class="kpi-strip">
            <div class="kpi"><span class="mono kv">4 / 5</span><span class="kl">Sessions</span></div>
            <div class="kpi"><span class="mono kv">28.4 km</span><span class="kl">Distance</span></div>
            <div class="kpi"><span class="mono kv">3h 42m</span><span class="kl">Active Time</span></div>
            <div class="kpi"><span class="mono kv" style="color:#10B981;">84%</span><span class="kl">Recovery</span></div>
          </div>
        </div>

        <div class="wk-grid">
          ${weekFit.map((w) => `
            <div class="wk-card ${w.st}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="mono" style="font-size:10.5px;color:#888;">${w.d}</span>
                ${w.st === 'done' ? `<span style="color:#10B981;">${IC.check}</span>` : `<span class="dot ${w.st === 'next' ? 'blue' : 'muted'}"></span>`}
              </div>
              <div class="med" style="font-size:12px;margin-top:8px;color:#EDEDED;">${w.act}</div>
              <div class="mono" style="font-size:10px;color:#71717A;margin-top:3px;">${w.metric}</div>
            </div>
          `).join('')}
        </div>
      </section>

      <!-- Bottom: Agent Command with clean human-readable traces (NO raw Composio names) -->
      <section class="cmd-sec">
        <div class="user-q">
          <span class="mono" style="font-size:10px;color:#888;">PROMPT · LIVE VOICE</span>
          <div style="font-size:13.5px;margin-top:4px;color:#EDEDED;">Check my unread Slack &amp; Gmail messages and make sure Friday's strength workout fits before meetings.</div>
        </div>

        <div class="steps-row">
          <div class="step-chip"><span class="dot green"></span>Checked Slack<span class="mono ms">142ms</span></div>
          <div class="step-chip"><span class="dot green"></span>Searched Gmail<span class="mono ms">310ms</span></div>
          <div class="step-chip"><span class="dot green"></span>Read _context/fitness/week-49.md<span class="mono ms">12ms</span></div>
          <div class="step-chip"><span class="dot green"></span>Checked Friday Calendar<span class="mono ms">88ms</span></div>
        </div>

        <div class="ans-card">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
            ${orbSvg(18, 'amber')}
            <span class="semi" style="font-size:12.5px;">Jarvis</span>
            <span class="mono" style="font-size:10px;color:#71717A;">context synced automatically</span>
          </div>
          <p style="font-size:13px;line-height:1.58;color:#D4D4D8;">
            Friday morning is open until 10:00 — keeping <strong>Lower Strength at 08:30</strong> leaves 40 minutes before your first sync. You also have 2 unread threads (Elena in Gmail, Marcus in Slack) with drafted replies queued for your approval.
          </p>
        </div>

        <div class="cmd-bar">
          <span style="color:#0070F3;">${IC.mic}</span>
          <span style="flex:1;font-size:12.5px;color:#71717A;">Log a workout, hop a meeting, or ask Jarvis...</span>
          <span class="btn primary" style="padding:5px 11px;">Send</span>
        </div>
      </section>
    </main>

    <aside class="lanes">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <span class="mono" style="font-size:10.5px;letter-spacing:0.08em;color:#888;">PARALLEL SUBAGENT</span>
        <span class="badge"><span class="dot blue"></span>2 Active</span>
      </div>

      <div class="lane-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="semi" style="font-size:12.5px;">Inbox Triage</span>
          <span class="badge"><span class="dot blue"></span>Running</span>
        </div>
        <div style="font-size:11.5px;color:#888;margin-top:6px;">Drafting replies for Elena &amp; Marcus based on Q4 roadmap notes.</div>
        <div class="pbar"><div style="width:72%;height:100%;background:#0070F3;"></div></div>
      </div>

      <div class="lane-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="semi" style="font-size:12.5px;">Calendar Prep</span>
          <span class="badge"><span class="dot green"></span>Done</span>
        </div>
        <div style="font-size:11.5px;color:#888;margin-top:6px;">Attached Hop links and Second Brain brief to Tue 10:00 event.</div>
      </div>

      <div class="lane-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="semi" style="font-size:12.5px;">Fitness Log Sync</span>
          <span class="badge"><span class="dot green"></span>Synced</span>
        </div>
        <div style="font-size:11.5px;color:#888;margin-top:6px;">Mirrored Apple Health &amp; Strava run metrics into _context/fitness/week-49.md.</div>
      </div>
    </aside>
  </div>
</div>
`, `
body { background: #000000; color: #EDEDED; padding: 18px 22px; }
.frame {
  width: 100%; height: 100%; background: #000000; border-radius: 12px;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.14); display: flex; flex-direction: column; overflow: hidden;
}
.top {
  height: 46px; background: #000000; box-shadow: 0 1px 0 rgba(255,255,255,0.1);
  display: flex; align-items: center; justify-content: space-between; padding: 0 16px; flex-shrink: 0;
}
.badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 9999px;
  background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.12); font-size: 11px; color: #A1A1AA;
}
.btn.primary {
  display: inline-flex; align-items: center; border-radius: 6px; font-size: 12px; font-weight: 600;
  background: #FFFFFF; color: #000000;
}
.body { flex: 1; display: flex; min-height: 0; }
.rail {
  width: 52px; background: #000000; box-shadow: 1px 0 0 rgba(255,255,255,0.1);
  display: flex; flex-direction: column; align-items: center; padding: 12px 0; gap: 8px; flex-shrink: 0;
}
.rail-orb {
  width: 32px; height: 32px; border-radius: 8px; background: #111111;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: center; margin-bottom: 6px;
}
.r-ic { width: 34px; height: 34px; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #71717A; }
.r-ic.on { background: #171717; color: #FFFFFF; box-shadow: 0 0 0 1px rgba(255,255,255,0.14); }
.r-ic.on-sub { color: #10B981; }
.cockpit { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.fit-sec { padding: 18px 24px; box-shadow: 0 1px 0 rgba(255,255,255,0.1); background: #050505; }
.kpi-strip { display: flex; gap: 18px; }
.kpi { display: flex; flex-direction: column; align-items: flex-end; }
.kv { font-size: 15px; font-weight: 600; color: #FFFFFF; }
.kl { font-size: 10.5px; color: #71717A; }
.wk-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; }
.wk-card {
  padding: 11px; border-radius: 8px; background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.1);
}
.wk-card.next { box-shadow: 0 0 0 1px rgba(0,112,243,0.6); }
.cmd-sec { flex: 1; padding: 18px 24px; display: flex; flex-direction: column; gap: 12px; background: #000000; }
.user-q { padding: 12px 15px; border-radius: 8px; background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.1); }
.steps-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.step-chip {
  display: flex; align-items: center; gap: 7px; padding: 7px 10px; border-radius: 6px;
  background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.09); font-size: 11.5px; color: #D4D4D8;
}
.step-chip .ms { margin-left: auto; font-size: 10px; color: #71717A; }
.ans-card { padding: 16px; border-radius: 10px; background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.11); }
.cmd-bar {
  margin-top: auto; padding: 9px 13px; border-radius: 8px; background: #0A0A0A;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.15); display: flex; align-items: center; gap: 10px;
}
.lanes {
  width: 318px; background: #050505; box-shadow: -1px 0 0 rgba(255,255,255,0.1);
  padding: 18px 16px; display: flex; flex-direction: column; gap: 10px; flex-shrink: 0;
}
.lane-card {
  padding: 14px; border-radius: 10px; background: #0A0A0A; box-shadow: 0 0 0 1px rgba(255,255,255,0.1);
}
.pbar { height: 3px; border-radius: 9999px; background: #171717; margin-top: 10px; overflow: hidden; }
`);

// ------------------------------------------------------------------
// V4: Geist Calm Minimal (Light Single-Stream + App Connect Strip + Slide-over Event Hop)
// ------------------------------------------------------------------
const v4 = wrap('V4 · Geist Calm Minimal', `
<div class="frame">
  <header class="top">
    <div style="display:flex;align-items:center;gap:12px;">
      <div class="lights"><span class="r"></span><span class="y"></span><span class="g"></span></div>
      <span class="semi" style="font-size:13px;">Jarvis</span>
      <div class="top-tabs">
        <span class="tt on">Stream</span>
        <span class="tt">Inbox <span class="mono" style="color:#0070F3;">7</span></span>
        <span class="tt">Calendar</span>
        <span class="tt">Fitness <span class="mono" style="color:#10B981;">4/5</span></span>
        <span class="tt">Categories</span>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <span class="badge"><span class="dot blue"></span>Parallel Subagent: 2</span>
      <span class="badge"><span class="dot green"></span>Connected Apps: 4</span>
    </div>
  </header>

  <div class="main-wrap">
    <div class="center-col">
      <!-- Clean App Connection Strip (no raw tool names) -->
      <div class="conn-strip">
        <span class="mono" style="font-size:10px;color:#666;">CONNECTED APPS</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <span class="app-pill"><span class="dot green"></span>Slack</span>
          <span class="app-pill"><span class="dot green"></span>Gmail</span>
          <span class="app-pill"><span class="dot green"></span>Google Calendar</span>
          <span class="app-pill"><span class="dot green"></span>Apple Health</span>
          <span class="app-pill add">${IC.plus} Connect App</span>
        </div>
      </div>

      <!-- Minimal Stream Cards -->
      <div class="stream-card">
        <div class="sc-top">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="dot blue"></span>
            <span class="semi" style="font-size:13px;">Elena Rostova</span>
            <span class="badge">Gmail · 4m ago</span>
          </div>
          <span class="mono" style="font-size:10.5px;color:#666;">Needs Reply</span>
        </div>
        <div style="font-size:14px;font-weight:500;margin-top:8px;">Contract redlines &amp; Thursday sync</div>
        <p style="font-size:13px;color:#52525B;line-height:1.55;margin-top:5px;">
          Legal approved clause 4.2. Confirm local macOS storage policy before Thursday's 14:00 review.
        </p>
        <div class="draft-min">
          <div class="mono" style="font-size:10px;color:#666;margin-bottom:5px;">SUGGESTED REPLY · SECOND BRAIN VERIFIED</div>
          <div style="font-size:12.5px;color:#171717;line-height:1.5;">Hi Elena — confirmed, all caches stay local on macOS and OAuth tokens remain in Apple Keychain. Thursday 14:00 works.</div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
            <span class="btn">Edit</span>
            <span class="btn primary">Approve &amp; Send</span>
          </div>
        </div>
      </div>

      <div class="stream-card">
        <div class="sc-top">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="dot green"></span>
            <span class="semi" style="font-size:13px;">Weekly Fitness Summary · Week 49</span>
          </div>
          <span class="mono" style="font-size:10.5px;color:#10B981;">4 of 5 sessions complete</span>
        </div>
        <div style="display:flex;gap:14px;margin-top:10px;font-size:12.5px;color:#52525B;">
          <span>Run: <strong style="color:#171717;" class="mono">28.4 km</strong></span>
          <span>Strength: <strong style="color:#171717;" class="mono">1 / 2</strong></span>
          <span>Next: <strong style="color:#171717;">Lower Strength · Fri 08:30</strong></span>
        </div>
      </div>

      <div class="min-composer">
        ${orbSvg(22, 'amber')}
        <span style="flex:1;font-size:13px;color:#71717A;">Ask Jarvis anything, switch category, or hold ⌃⌥ to talk...</span>
        <span class="kbd">⌃⌥</span>
      </div>
    </div>

    <!-- Floating Slide-over Opened Event Card with Hop Field -->
    <aside class="hop-drawer">
      <div class="mono" style="font-size:10px;color:#0070F3;letter-spacing:0.08em;">NEXT CALENDAR EVENT</div>
      <h2 style="font-size:17px;letter-spacing:-0.025em;margin-top:6px;">Vendor Contract Review</h2>
      <div class="mono" style="font-size:11px;color:#666;margin-top:3px;">Thu Dec 10 · 14:00 – 15:00</div>

      <div class="hop-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span class="semi" style="font-size:12px;display:flex;align-items:center;gap:5px;">${IC.hop} Hop</span>
          <span class="kbd">H</span>
        </div>
        <div class="hop-in">Hop into Meet, thread, or new time...</div>
        <div class="btn primary" style="width:100%;justify-content:center;margin-top:8px;">${IC.video} Hop Into Call</div>
        <div class="hop-list">
          <div class="hl-row"><span>${IC.mail} Hop to Elena's Gmail thread</span><span style="color:#666;">${IC.arrow}</span></div>
          <div class="hl-row"><span>${IC.brain} Hop to vendor-review.md</span><span style="color:#666;">${IC.arrow}</span></div>
          <div class="hl-row"><span>${IC.cal} Hop slot +30m (14:30)</span><span style="color:#666;">${IC.arrow}</span></div>
        </div>
      </div>

      <div class="orb-corner">
        <span style="font-size:11px;color:#666;">Always-on orb</span>
        <div class="dark-orb">${orbSvg(54, 'amber')}</div>
      </div>
    </aside>
  </div>
</div>
`, `
body { background: #F5F5F5; color: #171717; padding: 20px 26px; }
.frame {
  width: 100%; height: 100%; background: #FAFAFA; border-radius: 12px;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.08), 0 24px 60px rgba(0,0,0,0.07);
  display: flex; flex-direction: column; overflow: hidden;
}
.top {
  height: 50px; background: #FFFFFF; box-shadow: 0 1px 0 rgba(0,0,0,0.07);
  display: flex; align-items: center; justify-content: space-between; padding: 0 18px; flex-shrink: 0;
}
.top-tabs { display: flex; gap: 4px; margin-left: 14px; }
.tt { font-size: 12.5px; color: #666; padding: 5px 10px; border-radius: 6px; }
.tt.on { background: #F4F4F5; color: #171717; font-weight: 500; }
.badge {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 9999px;
  background: #FAFAFA; box-shadow: 0 0 0 1px rgba(0,0,0,0.08); font-size: 11px; color: #52525B;
}
.kbd { background: #F4F4F5; color: #52525B; box-shadow: 0 0 0 1px rgba(0,0,0,0.08); }
.main-wrap { flex: 1; display: flex; min-height: 0; }
.center-col { flex: 1; padding: 24px 36px; display: flex; flex-direction: column; gap: 16px; }
.conn-strip {
  display: flex; justify-content: space-between; align-items: center; padding: 10px 14px;
  border-radius: 8px; background: #FFFFFF; box-shadow: 0 0 0 1px rgba(0,0,0,0.07);
}
.app-pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 9999px;
  background: #FAFAFA; box-shadow: 0 0 0 1px rgba(0,0,0,0.08); font-size: 11.5px; color: #171717;
}
.app-pill.add { color: #0070F3; box-shadow: 0 0 0 1px rgba(0,112,243,0.28); }
.stream-card {
  padding: 18px 20px; border-radius: 12px; background: #FFFFFF; box-shadow: 0 0 0 1px rgba(0,0,0,0.08);
}
.sc-top { display: flex; justify-content: space-between; align-items: center; }
.draft-min {
  margin-top: 14px; padding: 12px 14px; border-radius: 8px; background: #FAFAFA;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.07);
}
.btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 6px;
  font-size: 12px; font-weight: 500; background: #FFFFFF; color: #171717; box-shadow: 0 0 0 1px rgba(0,0,0,0.12);
}
.btn.primary { background: #000000; color: #FFFFFF; box-shadow: none; font-weight: 600; }
.min-composer {
  margin-top: auto; padding: 11px 15px; border-radius: 10px; background: #FFFFFF;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.12), 0 8px 24px rgba(0,0,0,0.05);
  display: flex; align-items: center; gap: 11px;
}
.hop-drawer {
  width: 344px; background: #FFFFFF; box-shadow: -1px 0 0 rgba(0,0,0,0.07);
  padding: 24px 22px; display: flex; flex-direction: column; flex-shrink: 0;
}
.hop-box {
  margin-top: 16px; padding: 14px; border-radius: 10px; background: #FAFAFA;
  box-shadow: 0 0 0 1px rgba(0,0,0,0.09);
}
.hop-in {
  padding: 8px 10px; border-radius: 6px; background: #FFFFFF;
  box-shadow: 0 0 0 1px rgba(0,112,243,0.45); font-size: 12px; color: #666;
}
.hop-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
.hl-row {
  display: flex; justify-content: space-between; align-items: center; padding: 7px 10px;
  border-radius: 6px; background: #FFFFFF; box-shadow: 0 0 0 1px rgba(0,0,0,0.07); font-size: 12px;
}
.hl-row > span:first-child { display: flex; align-items: center; gap: 7px; }
.orb-corner {
  margin-top: auto; display: flex; align-items: center; justify-content: flex-end; gap: 10px;
}
.dark-orb {
  width: 62px; height: 62px; border-radius: 9999px; background: #0A0A0A;
  box-shadow: 0 10px 26px rgba(0,0,0,0.22); display: flex; align-items: center; justify-content: center;
}
`);

const outFiles = [
  ['v1-geist-obsidian.html', v1],
  ['v2-geist-paper-calendar-hop.html', v2],
  ['v3-geist-cockpit-fitness.html', v3],
  ['v4-geist-calm-minimal.html', v4],
];

for (const [name, content] of outFiles) {
  fs.writeFileSync(path.join(OUT, name), content);
  console.log('wrote', name);
}
