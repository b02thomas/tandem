"""Starts the brain: the only module that wires the others together (CONTRACTS §5)."""

import logging
import os
import stat
import sys
import threading

import uvicorn

from tandem_brain import config as config_mod
from tandem_brain import harness, logs
from tandem_brain.senses import Senses, relay_commands
from tandem_brain.server.app import create_app


def exit_when_parent_goes() -> None:
    """The app shell starts the brain with a pipe on stdin and holds it open. When the pipe closes the app is gone
    (quit, crash or killed), so the brain ends too. Without a pipe (a terminal, /dev/null) nothing is watched."""
    try:
        piped = stat.S_ISFIFO(os.fstat(sys.stdin.fileno()).st_mode)
    except (OSError, ValueError, AttributeError):
        piped = False
    if not piped:
        return

    def watch() -> None:
        while sys.stdin.buffer.read(4096):
            pass
        logging.getLogger("tandem_brain").info("stop: the app's pipe closed")
        # os._exit skips every run's own cleanup, so the harnesses and their run-token files go first.
        harness.LIVE.abandon()
        os._exit(0)

    threading.Thread(target=watch, name="parent-watch", daemon=True).start()


def main() -> None:
    config = config_mod.from_env()
    log = logs.setup(config.log_file, [config.token])
    exit_when_parent_goes()
    # Without a senses port (the brain started on its own) there is no one to relay sign-ins and keys to.
    senses = Senses(config) if config.senses_port else None
    app = create_app(config, commands=relay_commands(senses) if senses else None, events=senses.auth_events if senses else None)
    log.info("start port=%s home=%s", config.brain_port, config.home)
    # 127.0.0.1 only (CONTRACTS §1); uvicorn's own access log stays off so no request line is written twice.
    uvicorn.run(app, host="127.0.0.1", port=config.brain_port, log_config=None, access_log=False)


if __name__ == "__main__":
    main()
