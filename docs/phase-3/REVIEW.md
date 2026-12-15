# Phase 3 · REVIEW

Code-Guardian-Diff-Reviews je Meilenstein: Bereich (`main..HEAD`), Befunde (CONFIRMED/SUSPECTED), Behebung, erneute Prüfung.

## Plan-Review (2026-12-15)
Folgt nach dem Kalt-Review der Plandokumente.

**Kalt-Review `cg-plan-reviewer`** (Beleg: `.code-guardian-evidence/2026-12-15--plan-reviewer-1277e395/`): 12 Befunde, 10 CONFIRMED, 2 SUSPECTED. Alle eingearbeitet:

1. CLI-Harnesses haben keine Datei-Tools. In §18/T19.3 sind sie jetzt als **neu** markiert: `fs_read`, `fs_list`, `fs_write` in der Brain-MCP.
2. `Scope` gibt es schon. Er wird erweitert, nicht neu gebaut; `scope.repo` bleibt.
3. `runs.cancel` gibt es schon (`main.py:323`). T19.4 nutzt ihn.
4. Scheduler: Routen mit `:<id>` laufen still ins Leere. Jetzt gilt `every(..., payload)`, `cancel(task_id)` und eine Route `wearables.sync` (§19, T20.5).
5. `whoop`/`strava` fehlen in `ALLOWED_TOOLKITS`. T20.2/T20.3 nehmen sie zuerst auf.
6. `composio.link/disconnect` gibt es als Befehl nicht. Gemeint ist `SensesComposioClient.link/disconnect` → Senses-Routen.
7. `macro_targets` verlangt `calories` und `weight_kg`. Die Signatur von `weekly_goals` ist erweitert.
8. Zwei weitere `_raw`-Schreibsperren gab es (`workspace/__init__.py:208-209`, `local_files.py`). Sie sind in T17.3 aufgenommen.
9. Die Umbenennungsliste war unvollständig. Die gefundenen Stellen und ein erweitertes `rg`-Muster sind in T17.1 aufgenommen.
10. §-Kollision mit Phase-2-§16. Phase 3 ist jetzt §17–§21.
11. (SUSPECTED) `harness.models` wird in `harness/detection.py` registriert, nicht in `server/app.py`. Übernommen.
12. (SUSPECTED) `automation_run` braucht `t`, `d` und `x`. Übernommen.
