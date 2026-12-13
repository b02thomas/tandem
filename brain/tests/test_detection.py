import pytest

from tandem_brain.errors import CommandError
from tandem_brain.harness.detection import detection_commands


@pytest.mark.asyncio
async def test_custom_harness_detection_and_approved_install(tmp_path):
    calls = []
    installed = False

    async def execute(args, *, installing=None):
        nonlocal installed
        calls.append(args)
        if args[0] == "npm":
            installed = True
            return True, ""
        return installed and args[-1] == "--version", "Hermes v1.2.3"

    class Senses:
        async def call(self, method, path, body):
            assert (method, path) == ("POST", "/harness/install-check")
            assert body == {"command": "npm install -g hermes-cli"}
            return {"allowed": True}

    commands = detection_commands(tmp_path, Senses(), lambda *_: None, execute=execute)
    assert await commands["harness.list"]({}) == []
    folder = tmp_path / "Harnesses/hermes"
    folder.mkdir(parents=True)
    (folder / "HARNESS.toml").write_text('''name = "Hermes"
[detect]
version = ["hermes", "--version"]
login_status = ["hermes", "whoami"]
install = "npm install -g hermes-cli"
''')
    row, = await commands["harness.list"]({})
    assert row["n"] == "Hermes" and not row["ver"]
    assert await commands["harness.list"]({}) == [row]
    assert len(calls) == 1
    for args in [{}, {"approved": True, "command": "changed"}]:
        with pytest.raises(CommandError, match="approval"):
            await commands["harness.install"]({"name": "hermes", **args})
    assert len(calls) == 1
    row = await commands["harness.install"]({"name": "hermes", "approved": True, "command": row["inst"]})
    assert row["ver"] == "1.2.3" and row["login"] == "Signed out"
    assert calls[1] == ["npm", "install", "-g", "hermes-cli"]
    installed = False
    assert not (await commands["harness.detect"]({"name": "hermes"}))["ver"]
