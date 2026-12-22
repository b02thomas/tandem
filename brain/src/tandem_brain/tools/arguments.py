"""Tool arguments as models send them, for the in-process agent and /mcp alike."""

from __future__ import annotations

import inspect
from collections.abc import Callable, Collection, Mapping
from typing import Any


def without_nulls(args: Mapping[str, Any], required: Collection[str]) -> dict[str, Any]:
    """Models write null for "not given". For an optional field that means: leave it out, so its default applies."""
    return {name: value for name, value in args.items() if value is not None or name in required}


def required_fields(fn: Callable[..., Any]) -> frozenset[str]:
    return frozenset(name for name, field in inspect.signature(fn).parameters.items() if field.default is inspect.Parameter.empty)
