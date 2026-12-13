"""Start the macOS release on a restricted PATH and wait for its own Python listener."""
import json
import os
import sqlite3
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

root = Path(__file__).resolve().parents[4]
app_path = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else root / "desktop/target/release/bundle/macos/Tandem.app"
bundle = app_path / "Contents"
python = bundle / "Resources/brain/bin/python3.13"
if not python.is_file() or not (bundle / "Resources/sidecar/sidekick.mjs").is_file():
    raise SystemExit("Build the macOS release with TAURI_BUNDLES=app ./scripts/build.sh release")
if sp.run(["pgrep", "-ix", "tandem"], stdout=sp.DEVNULL).returncode != 1:
    raise SystemExit("Quit existing Tandem before running the isolated release")
with tempfile.TemporaryDirectory(prefix="tandem-release-") as home:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("TANDEM_", "JARVIS_"))}
    env.update(TANDEM_DATA_DIR=home, HOME=home, PATH="/usr/bin:/bin")
    start = time.monotonic()
    app = sp.Popen([bundle / "MacOS/tandem"], env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        db = Path(home) / "Tandem/Data/tandem.db"
        while time.monotonic() - start < 60 and app.poll() is None:
            time.sleep(.2)
            if not db.is_file():
                continue
            children = sp.check_output(["ps", "-axo", "ppid=,pid=,comm="], text=True)
            for line in children.splitlines():
                parent, pid, command = line.split(None, 2)
                if parent == str(app.pid) and command == str(python):
                    if sp.run(["/usr/sbin/lsof", "-nP", "-a", "-p", pid, "-iTCP", "-sTCP:LISTEN"], stdout=sp.DEVNULL).returncode == 0:
                        elapsed = round(1000 * (time.monotonic() - start))
                        if not (db.parents[1] / "Agents/main/AGENT.md").is_file():
                            raise SystemExit("Fresh launch did not create the main agent")
                        with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as store:
                            store.execute("SELECT snooze_until FROM card LIMIT 0")
                        store.close()
                        print(json.dumps({"store": True, "main_agent": True, "bundled_python_listening_ms": elapsed}))
                        raise SystemExit(0)
        raise SystemExit(f"Release failed to start its bundled brain, Store present = {db.is_file()}, exit = {app.poll()}")
    finally:
        app.terminate()
        app.wait(timeout=15)
