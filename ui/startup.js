// Runs before the workspace modules can block on the native bridge.
if (globalThis.__TAURI__) {
  const logo = new URL('assets/tandem.svg', document.currentScript.src);
  const splash = document.createElement('div');
  splash.id = 'startup';
  splash.setAttribute('role', 'status');
  splash.setAttribute('aria-label', 'Starting Tandem');
  const fragments = Array.from({ length: 100 }, (_, i) => {
    const x = i % 10, y = Math.floor(i / 10);
    const delay = ((x + 9 - y) * .009 + (i * 17 % 13) / 13 * .04) * 3600;
    return `<svg class="fragment" style="--delay:${delay}ms;--x:${(x-5)*4}px;--y:${(y-5)*4}px"
      x="${x*10}" y="${y*10}" width="10.06" height="10.06" viewBox="${x*10} ${y*10} 10.06 10.06" overflow="hidden"><use href="#startup-mark"/></svg>`;
  }).join('');
  // The two stripes and jumping dot are the separate layers of assets/tandem.svg.
  splash.innerHTML = `<img alt="" src="${logo}"><svg viewBox="0 0 100 100" aria-hidden="true">
    <defs><g id="startup-mark"><defs><radialGradient id="startup-sky" cx=".8" cy=".1" r=".92"><stop stop-color="#21426a"/><stop offset="1" stop-color="#101117"/></radialGradient></defs>
<rect x="1" y="1" width="98" height="98" rx="24" fill="url(#startup-sky)" stroke="#39404c" stroke-width="2"/>
<path fill="white" d="M17 76 41 30Q44 24 51 24H62L35 76ZM43 76 61 42H79L64 70Q61 76 54 76Z"/>
</g></defs>
    ${fragments}<g class="spark"><g transform="translate(66 14) scale(3)">
<path fill="#1e3a8a" d="M2 0h4v1h1v1h1v4H7v1H6v1H2V7H1V6H0V2h1V1h1Z"/>
<path fill="#3b82f6" d="M2 0h3v1h1v1h1v2h1v2H6v1H3V6H1V5H0V2h2Z"/>
<path fill="#7dd3fc" d="M2 1h3v1H4v1H2v1H1V2h1ZM4 5h2V4h1v2H4Z"/>
<path fill="#e0f2fe" d="M2 2h1v1H2ZM5 5h1v1H5Z"/>
</g>
</g></svg>`;
  document.body.append(splash);
  const start = performance.now();
  const fallback = setTimeout(() => {
    const retry = document.createElement('div');
    retry.className = 'retry';
    retry.innerHTML = '<p>Startup is taking longer than usual.</p><button>Retry</button>';
    retry.querySelector('button').onclick = () => location.reload();
    splash.append(retry);
  }, 30000);
  window.addEventListener('tandem-ready', () => {
    clearTimeout(fallback);
    // Let the dot land on a fast launch. Never wait for another loop on a slow one.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fromSetup = document.referrer.endsWith('/onboarding/index.html');
    setTimeout(() => {
      splash.classList.add('leaving');
      setTimeout(() => splash.remove(), reduced ? 0 : 210);
    }, reduced || fromSetup ? 0 : Math.max(0, 2150 - (performance.now() - start)));
  }, { once: true });
  window.addEventListener('tandem-start-error', () => {
    clearTimeout(fallback);
    splash.remove();
  }, { once: true });
}
