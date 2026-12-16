"""The one error a command raises to answer `{ok: false, error: {code, message}}` (CONTRACTS §2). Modules raise it
without knowing about the server; the server turns it into the reply."""


class CommandError(Exception):
    def __init__(self, code: str, message: str, **data: object):
        super().__init__(message)
        self.code = code
        # Extra fields the reply carries next to code and message (e.g. `install` for harness_missing, §18).
        self.data = data
