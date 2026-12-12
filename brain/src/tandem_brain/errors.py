"""The one error a command raises to answer `{ok: false, error: {code, message}}` (CONTRACTS §2). Modules raise it
without knowing about the server; the server turns it into the reply."""


class CommandError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
