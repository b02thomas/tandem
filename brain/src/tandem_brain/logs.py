"""The brain's log: Data/logs/brain.log, rotated at 5 MB, never holding a token or key (CONTRACTS §1)."""

import logging
import os
import re
from logging.handlers import RotatingFileHandler
from pathlib import Path

REDACTED = "[redacted]"
# The same shapes senses' redactValue hides: bearer headers and the usual API key forms.
_SHAPES = re.compile(r"(Bearer\s+)\S+|\b(sk-[A-Za-z0-9_-]{8,}|ak_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,})")


class RedactTokens(logging.Filter):
    """Replaces the launch token and anything shaped like a key in each record before it is written."""

    def __init__(self, secrets: list[str]):
        super().__init__()
        self.secrets = [s for s in secrets if s]

    def redact(self, text: str) -> str:
        for s in self.secrets:
            text = text.replace(s, REDACTED)
        return _SHAPES.sub(lambda m: f"{m.group(1)}{REDACTED}" if m.group(1) else REDACTED, text)

    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = self.redact(record.getMessage())
        record.args = None
        # A traceback carries the exception's text too: format it here, redacted, and keep only that.
        if record.exc_info:
            record.exc_text = logging.Formatter().formatException(record.exc_info)
            record.exc_info = None
        if record.exc_text:
            record.exc_text = self.redact(record.exc_text)
        if record.stack_info:
            record.stack_info = self.redact(record.stack_info)
        return True


class PrivateFileHandler(RotatingFileHandler):
    """A rotating log only this user can read, the rotated file included."""

    def _open(self):
        fd = os.open(self.baseFilename, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        os.chmod(self.baseFilename, 0o600)
        return os.fdopen(fd, self.mode, encoding=self.encoding)


def setup(log_file: Path, secrets: list[str]) -> logging.Logger:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    handler = PrivateFileHandler(log_file, maxBytes=5 * 1024 * 1024, backupCount=1, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    handler.addFilter(RedactTokens(secrets))
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    root.addHandler(handler)
    return logging.getLogger("tandem_brain")
