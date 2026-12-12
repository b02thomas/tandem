"""Everything the brain reads from its environment (CONTRACTS §1), in one place."""

import os
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Config:
    token: str
    home: Path
    brain_port: int
    senses_port: int

    @property
    def senses_url(self) -> str:
        return f"http://127.0.0.1:{self.senses_port}"

    @property
    def log_file(self) -> Path:
        return self.home / "Data" / "logs" / "brain.log"


def from_env(env: Mapping[str, str] | None = None) -> Config:
    """TANDEM_TOKEN is required: without it nothing could check who is calling, so the brain does not start."""
    env = os.environ if env is None else env
    token = env.get("TANDEM_TOKEN", "")
    if not token:
        sys.exit("tandem-brain: TANDEM_TOKEN is not set; the app shell starts the brain with it")
    return Config(
        token=token,
        home=home_from_env(env),
        brain_port=int(env.get("TANDEM_BRAIN_PORT") or 0),
        senses_port=int(env.get("TANDEM_SENSES_PORT") or 0),
    )


def home_from_env(env: Mapping[str, str] | None = None) -> Path:
    """The Tandem folder: TANDEM_HOME (set by the app shell, or by tests), else ~/Tandem."""
    env = os.environ if env is None else env
    return Path(env["TANDEM_HOME"]) if env.get("TANDEM_HOME") else Path.home() / "Tandem"
