"""Starts the brain: the only module that wires the others together (CONTRACTS §5)."""

import logging
import os
import stat
import sys
import threading

import uvicorn

from tandem_brain import config as config_mod
from tandem_brain import harness, logs
from tandem_brain.events import Hub
from tandem_brain.senses import Senses, relay_commands
from tandem_brain.server.app import create_app
from tandem_brain.store import Store
from tandem_brain.store.commands import store_commands
from tandem_brain.tools.registry import create_registry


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


def seed_demo() -> None:
    """`tandem-brain --seed demo`: the fake adapter's sample data into an empty Store (T5.1), then exit."""
    from tandem_brain.store.seed import demo_data, seed

    home = config_mod.home_from_env()
    (home / "Data").mkdir(parents=True, exist_ok=True)
    store = Store(home / "Data" / "tandem.db")
    try:
        n = seed(store, *demo_data())
    finally:
        store.close()
    print(f"seeded {n} rows into {home / 'Data' / 'tandem.db'}")


def main() -> None:
    if sys.argv[1:] == ["--seed", "demo"]:
        return seed_demo()
    config = config_mod.from_env()
    log = logs.setup(config.log_file, [config.token])
    exit_when_parent_goes()
    store = Store(config.home / "Data" / "tandem.db")
    tool_registry = create_registry(store)
    # Without a senses port (the brain started on its own) there is no one to relay sign-ins and keys to.
    senses = Senses(config) if config.senses_port else None
    hub = Hub(senses.auth_events) if senses else Hub()
    store.subscribe(lambda e: hub.publish("changed", e))
    commands = {**store_commands(store), **(relay_commands(senses) if senses else {})}
    app = create_app(config, commands=commands, events=hub.stream, publish_event=hub.publish, tool_functions=tool_registry.functions)
    log.info("start port=%s home=%s", config.brain_port, config.home)
    # 127.0.0.1 only (CONTRACTS §1); uvicorn's own access log stays off so no request line is written twice.
    uvicorn.run(app, host="127.0.0.1", port=config.brain_port, log_config=None, access_log=False)


if __name__ == "__main__":
    main()
