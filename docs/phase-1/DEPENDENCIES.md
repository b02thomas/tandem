# Dependencies added in Phase 1

Add a row before installing. Commit the lockfile in the same commit.

| Package | Version | Layer | Weekly downloads | Repository | Licence | Install scripts? | Why it is needed |
|---|---|---|---|---|---|---|---|
| tauri-cli (machine tool, `cargo install`) | 2.13.0 (`^2 --locked`, as upstream `release.yml:96`) | build tool | 2.09 M total, 0.52 M recent (crates.io, 11 Dec 2026) | github.com/tauri-apps/tauri (since 2019) | Apache-2.0 OR MIT | none beyond cargo's own build scripts | `build.sh` needs `cargo tauri build` for every .app bundle (debug bundle for T1.1, release for T8.16/T8.19). Not a project dependency: no lockfile in the repo changes |
| starlette (brain) | 1.10.0 | runtime | 190.2 M (pypistats, 11 Dec 2026) | github.com/Kludex/starlette (since 2018) | BSD-3-Clause | none (wheel) | brain HTTP + WebSocket server (T3.1); the MCP SDK mounts on it (T3.5) |
| uvicorn (brain) | 0.56.0 | runtime | 192.6 M | github.com/Kludex/uvicorn (since 2017) | BSD-3-Clause | none (wheel) | runs the brain's ASGI app on 127.0.0.1 |
| websockets (brain) | 17.4 | runtime | 146.1 M | github.com/python-websockets/websockets (since 2013) | BSD-3-Clause | none (wheel) | uvicorn's WebSocket protocol for the Bridge |
| mcp (brain) | 2.3.0 | runtime | 98.2 M | github.com/modelcontextprotocol/python-sdk (official, since 2024) | MIT | none (wheel) | `/mcp` streamable HTTP server for CLI harnesses (T3.5) |
| langchain-openai (brain) | 1.8.8 | runtime | 11.6 M | github.com/langchain-ai/langchain (since 2024) | MIT | none (wheel) | `models.chat_model(id)` → ChatOpenAI against senses' `/v1/chat/completions` (T3.4, CONTRACTS §3) |
| pytest (brain, dev) | 9.2.0 | dev | 252.4 M | github.com/pytest-dev/pytest (since 2010) | MIT | none (wheel) | `uv run pytest` |
| pytest-asyncio (brain, dev) | 1.5.0 | dev | 73.4 M | github.com/pytest-dev/pytest-asyncio (since 2015) | Apache-2.0 | none (wheel) | async tests (WebSocket, MCP client) |
| httpx (brain) | 0.29.0 | runtime (was dev until T3.7) | 228.5 M | github.com/encode/httpx (since 2019) | BSD-3-Clause | none (wheel) | the brain's client for senses (auth/keys relay, /events, T3.7); Starlette TestClient in tests. Already installed with openai/langchain-openai |
| getrandom (desktop, direct) | 0.3.4 | runtime | 2,985.6 M total, 999.9 M recent (crates.io, 11 Dec 2026); already in Cargo.lock as a Tauri dependency | github.com/rust-random/getrandom (since 2019) | MIT OR Apache-2.0 | its build script runs at compile time (already today, as a Tauri dependency) | the per-launch token: 32 bytes from the OS (T3.2, CONTRACTS §1). Already compiled into the app transitively; no new code enters the lockfile |
| @playwright/test (ui, dev) | 1.66.0 (exact) | dev | 147.6 M (npm, week of 4–10 Dec 2026) | github.com/microsoft/playwright (Microsoft, since 2020; 5 npm maintainers) | Apache-2.0 | none in @playwright/test, playwright or playwright-core 1.66.0 (registry `scripts`); the Chromium build is fetched separately by `npx playwright install chromium` | the workspace UI's browser suite (T4.4): the prototype's checks ported, run headless against ui/index.html with the fake adapter |
