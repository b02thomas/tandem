"""Harnesses: what runs an agent turn (CONTRACTS §5, §7)."""

import os
import signal
import threading


class Live:
    """What running harnesses leave on the machine: child processes and files holding a run token. A normal end
    cleans up after itself; when the brain has to exit at once (the app is gone), `abandon()` does it instead."""

    def __init__(self):
        self._lock = threading.Lock()
        self._children: set[int] = set()
        self._files: set[str] = set()

    def add_child(self, pid: int) -> None:
        with self._lock:
            self._children.add(pid)

    def drop_child(self, pid: int) -> None:
        with self._lock:
            self._children.discard(pid)

    def add_file(self, path: str) -> None:
        with self._lock:
            self._files.add(path)

    def drop_file(self, path: str) -> None:
        with self._lock:
            self._files.discard(path)

    def abandon(self) -> None:
        """Kills every child and removes every file now. Only for an exit that skips the runs' own cleanup."""
        with self._lock:
            children, files = list(self._children), list(self._files)
            self._children.clear()
            self._files.clear()
        for pid in children:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        for path in files:
            try:
                os.unlink(path)
            except FileNotFoundError:
                pass


LIVE = Live()

from tandem_brain.harness.runner import Harness, Run, approval_tools  # noqa: E402

__all__ = ["Harness", "LIVE", "Live", "Run", "approval_tools"]
