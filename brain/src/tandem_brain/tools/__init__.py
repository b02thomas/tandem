"""Tandem's tools, defined once (CONTRACTS §4): each is a typed Python function whose signature is its JSON schema
and whose docstring is its description. The same functions are offered in-process to deepagents and over MCP to the
CLI harnesses."""


def echo(text: str) -> str:
    """Return the text unchanged. A check that a harness reaches Tandem's tools."""
    return text


ALL = (echo,)
