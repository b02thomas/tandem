#!/usr/bin/env python3
"""Exercise the actual macOS workspace in an isolated data directory."""
import json
import os
import shutil
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
APP = ROOT / "desktop/target/debug/tandem"
os.chdir(ROOT)


def output(*args):
    return sp.check_output(args, text=True, timeout=30).strip()


def doctor():
    if sys.platform != "darwin" or not os.access(APP, os.X_OK):
        sys.exit("Need a macOS dev build. Run ./scripts/build.sh dev first.")
    for tool in ("swift", "osascript", "screencapture", "magick", "tesseract", "uv"):
        if not shutil.which(tool):
            sys.exit(f"Missing {tool}")
    if sp.run(["pgrep", "-ix", "tandem"], stdout=sp.DEVNULL).returncode != 1:
        sys.exit("Cannot establish exclusive use of Tandem. Quit any running copy.")
    if output("osascript", "-e", 'tell application "System Events" to get UI elements enabled') != "true":
        sys.exit("Accessibility unavailable")
    if sys.argv[1:] != ["doctor"] and output("swift", "-e", """
import Foundation
import CoreGraphics
let session: NSDictionary? = CGSessionCopyCurrentDictionary()
print(session?["CGSSessionScreenIsLocked"] as? Bool == true)
""") == "true":
        sys.exit("Native drive blocked by the locked macOS session. Unlock before capturing.")
    for path in (ROOT / "ui").rglob("*"):
        rel = path.relative_to(ROOT / "ui")
        if rel.parts[0] in ("node_modules", "test", "test-results", "overlay", "onboarding-legacy"):
            continue
        if path.is_file() and path.suffix in (".js", ".css", ".html"):
            if path.read_bytes() != (ROOT / "dist/workspace" / rel).read_bytes():
                sys.exit(f"Rebuild stale workspace asset {rel}")
    print("Doctor passed", output("git", "rev-parse", "--short", "HEAD"), flush=True)


def sidebar(path):
    crop = sp.check_output(["magick", path, "-resize", "1440x900", "-crop", "230x270+55+55",
                            "+repage", "-resize", "300%", "-alpha", "off", "-colorspace", "gray",
                            "-negate", "-contrast-stretch", "2%x1%", "png:-"])
    return sp.check_output(["tesseract", "stdin", "stdout", "--psm", "11"],
                           input=crop, stderr=sp.DEVNULL).decode().casefold()


def drive(app, home, evidence, onboarding):
    deadline = time.monotonic() + 40
    while not (home / "Data/tandem.db").exists():
        if app.poll() is not None or time.monotonic() > deadline:
            raise RuntimeError("The app did not create its scratch Store")
        time.sleep(.2)
    # The brain can create the Store before the shell registers its shortcuts.
    time.sleep(3)
    if output("pgrep", "-ix", "tandem") != str(app.pid):
        raise RuntimeError("Unexpected Tandem process before shortcut")
    if not onboarding:
        output("osascript", "-e", 'tell application "System Events" to key code 38 using {control down, option down}')
    time.sleep(3)
    # Use the workspace minimum size. macOS can resize the default frame to fit the display.
    swift = """
import CoreGraphics
for w in CGWindowListCopyWindowInfo(.optionOnScreenOnly,kCGNullWindowID) as! [[String:Any]]
where w["kCGWindowOwnerPID"] as? Int == PID {
    let size = w["kCGWindowBounds"] as! [String:Any]
    if w["kCGWindowLayer"] as? Int == 0 && (size["Width"] as! Int) >= 900 && (size["Height"] as! Int) >= 600 {
        print(w["kCGWindowNumber"]!)
    }
}
"""
    window = output("swift", "-e", swift.replace("PID {", f"{app.pid} {{"))
    if not window.isdigit():
        raise RuntimeError("Expected one workspace at least 900x600 from this launch")
    if onboarding:
        path = evidence / "welcome.png"
        output("screencapture", "-x", "-o", "-l", window, path)
        text = output("tesseract", path, "stdout", "--psm", "11").casefold()
        if "tandem" not in text or "your name" not in text:
            raise RuntimeError(f"Expected first-run Welcome screen. Inspect {path}")
        return {}
    agent = home / "Agents/fitness-coach"
    timings = {}
    for state in ("before", "added", "removed"):
        start = time.monotonic()
        if state == "added":
            shutil.copytree(home / "Agents/_templates/fitness-coach", agent)
        elif state == "removed":
            agent.rename(home.parent / "removed-agent")
        if state != "before":
            time.sleep(1.25)
        path = evidence / f"{state}.png"
        if app.poll() is not None:
            raise RuntimeError("Tandem exited before capture")
        output("screencapture", "-x", "-o", "-l", window, path)
        elapsed = time.monotonic() - start
        text = sidebar(path)
        if "tandem" not in text or ("fitness coach" in text) != (state == "added"):
            raise RuntimeError(f"Unexpected {state} sidebar. Inspect {path}")
        if state != "before":
            timings[state] = round(elapsed * 1000)
            if elapsed > 2:
                raise RuntimeError(f"{state} capture exceeded two seconds")
    return timings


def main():
    doctor()
    if sys.argv[1:] == ["doctor"]:
        return
    onboarding = sys.argv[1:] == ["onboarding"]
    if not onboarding and sys.argv[1:] != ["agents"]:
        sys.exit("Usage: native.py doctor | agents | onboarding")
    base = ROOT / ".code-guardian-evidence/verify-tandem"
    base.mkdir(parents=True, exist_ok=True)
    evidence = Path(tempfile.mkdtemp(prefix="native-", dir=base))
    print(evidence, flush=True)
    report = {"feature": sys.argv[1], "head": output("git", "rev-parse", "HEAD"), "dirty": bool(output("git", "status", "--porcelain")),
              "utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "result": "FAIL"}
    try:
        with tempfile.TemporaryDirectory(prefix="tandem-proof-") as scratch:
            home = Path(scratch) / "Tandem"
            shutil.copytree(ROOT / "templates/workspace", home)
            (home / "Data").mkdir(exist_ok=True)
            if not onboarding:
                (home / "_config/owner.md").write_text("# Owner\nName: Tandem Proof\n")
                (home / "Data/settings.json").write_text('{"onboarded":true,"setupVersion":2,"voice":false}')
            env = {k: v for k, v in os.environ.items() if not k.startswith("TANDEM_")}
            env["TANDEM_DATA_DIR"] = scratch
            app = sp.Popen([APP], env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
            try:
                report["capture_ms"] = drive(app, home, evidence, onboarding)
            finally:
                app.terminate()
                app.wait(timeout=15)
        report["result"] = "PASS"
    finally:
        (evidence / "result.json").write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report))


if __name__ == "__main__":
    main()
