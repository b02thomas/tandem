"""The Store's Bridge commands (CONTRACTS §2): store.read, store.apply, settings.get, settings.set."""

from typing import Any

from tandem_brain.store import Store


def store_commands(store: Store) -> dict[str, Any]:
    return {
        "store.read": lambda args: store.read(args),
        "store.apply": lambda args: store.apply(args, by="you"),
        "settings.get": lambda _args: store.settings_get(),
        "settings.set": lambda args: store.settings_set(args.get("values"), by="you"),
    }
