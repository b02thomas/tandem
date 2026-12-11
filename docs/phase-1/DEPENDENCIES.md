# Dependencies added in Phase 1

Add a row before installing. Commit the lockfile in the same commit.

| Package | Version | Layer | Weekly downloads | Repository | Licence | Install scripts? | Why it is needed |
|---|---|---|---|---|---|---|---|
| tauri-cli (machine tool, `cargo install`) | 2.13.0 (`^2 --locked`, as upstream `release.yml:96`) | build tool | 2.09 M total, 0.52 M recent (crates.io, 11 Dec 2026) | github.com/tauri-apps/tauri (since 2019) | Apache-2.0 OR MIT | none beyond cargo's own build scripts | `build.sh` needs `cargo tauri build` for every .app bundle (debug bundle for T1.1, release for T8.16/T8.19). Not a project dependency: no lockfile in the repo changes |
