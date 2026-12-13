import json

import pytest

from tandem_brain.mcp_tools import create_tools


class Senses:
    def __init__(self):
        self.calls = []

    async def call(self, method, path, body):
        self.calls.append((method, path, body))
        if path.endswith("/tools"):
            return {"tools": [
                {"server": "notes", "name": "search", "description": "Search notes", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": True}},
                {"server": "calendar", "name": "create", "description": "Create event", "inputSchema": {"type": "object"}, "secret": "must not cross boundary"},
            ]}
        return {"content": [{"type": "text", "text": "ok"}]}


@pytest.mark.asyncio
async def test_mcp_tools_list_metadata_without_secret_fields_and_proxy_call():
    senses = Senses()
    listing, call = create_tools(senses)

    rows = json.loads(await listing("notes"))
    result = json.loads(await call("calendar", "create", {"title": "Review"}))

    assert [row["name"] for row in rows] == ["search"]
    assert "must not cross boundary" not in await listing()
    assert result["content"][0]["text"] == "ok"
    assert senses.calls[1] == ("POST", "/brain/mcp/call", {
        "server": "calendar", "name": "create", "arguments": {"title": "Review"}, "approved": True,
    })
