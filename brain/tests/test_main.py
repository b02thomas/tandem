"""The brain as a process: it serves on its port, and it ends when the app's pipe to it closes (an app that crashed
or was killed cannot leave it running)."""

import os
import socket
import subprocess
import sys
import time
import urllib.request

TOKEN = "cd" * 32


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start(tmp_path, stdin):
    port = free_port()
    env = {**os.environ, "TANDEM_TOKEN": TOKEN, "TANDEM_HOME": str(tmp_path), "TANDEM_BRAIN_PORT": str(port)}
    proc = subprocess.Popen([sys.executable, "-m", "tandem_brain.main"], env=env, stdin=stdin,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    req = urllib.request.Request(f"http://127.0.0.1:{port}/health", headers={"Authorization": f"Bearer {TOKEN}"})
    for _ in range(100):
        try:
            with urllib.request.urlopen(req, timeout=1) as r:
                if r.status == 200:
                    return proc
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise AssertionError("the brain did not answer /health")


def test_the_brain_ends_when_the_apps_pipe_closes(tmp_path):
    proc = start(tmp_path, subprocess.PIPE)
    proc.stdin.close()
    try:
        assert proc.wait(timeout=5) is not None
    finally:
        proc.kill()


def test_without_a_pipe_it_keeps_running(tmp_path):
    proc = start(tmp_path, subprocess.DEVNULL)
    try:
        time.sleep(1)
        assert proc.poll() is None, "stdin at /dev/null is not the app's pipe"
    finally:
        proc.kill()
        proc.wait()


def test_when_the_app_goes_a_running_harness_goes_with_it(tmp_path):
    # The brain exits at once when the app's pipe closes; a CLI harness it started and the run token's config file
    # must not outlive it.
    import os
    import signal
    import subprocess
    import sys
    import time

    marker = tmp_path / "tandem-mcp-test.json"
    script = f"""
import subprocess, sys, time
from tandem_brain import harness, main
child = subprocess.Popen(["sleep", "60"])
open({str(marker)!r}, "w").write("{{}}")
harness.LIVE.add_child(child.pid)
harness.LIVE.add_file({str(marker)!r})
print(child.pid, flush=True)
main.exit_when_parent_goes()
time.sleep(30)
"""
    brain = subprocess.Popen([sys.executable, "-c", script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    child = int(brain.stdout.readline())
    brain.stdin.close()
    assert brain.wait(10) == 0
    for _ in range(50):
        try:
            os.kill(child, 0)
        except ProcessLookupError:
            break
        time.sleep(0.05)
    else:
        os.kill(child, signal.SIGKILL)
        raise AssertionError("the harness outlived the brain")
    assert not marker.exists(), "the run token's config file outlived the brain"
