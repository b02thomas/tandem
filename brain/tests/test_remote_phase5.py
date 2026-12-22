"""Phase 5 tests: remote_host (Tailscale, LaunchAgent, device registry) and companion gateway (cookie + /bridge WS proxy)."""

import json
import plistlib
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from tandem_brain.companion import SESSION_COOKIE, UNAUTHORIZED_WS, gateway
from tandem_brain.errors import CommandError
from tandem_brain.remote_host import (
    RemoteController,
    RemoteDevices,
    _assert_no_funnel,
    assert_loopback,
    build_launch_agent_plist,
    disable_tailscale_serve,
    enable_tailscale_serve,
    remote_commands,
    tailscale_status,
)


def test_loopback_and_no_funnel_invariants():
    assert_loopback("127.0.0.1")
    assert_loopback("localhost")
    for bad in ("0.0.0.0", "192.168.1.5", ""):
        with pytest.raises(ValueError):
            assert_loopback(bad)
    with pytest.raises(CommandError) as exc:
        _assert_no_funnel(["/usr/local/bin/tailscale", "funnel", "18765"])
    assert exc.value.code == "forbidden"


def test_tailscale_helpers_use_serve_never_funnel():
    calls = []

    def fake_runner(cmd, **_kwargs):
        calls.append(cmd)
        if cmd[1:4] == ["status", "--self", "--json"]:
            return SimpleNamespace(
                returncode=0,
                stdout=json.dumps({
                    "BackendState": "Running",
                    "Self": {"HostName": "Mac Mini", "DNSName": "mac-mini.tail123.ts.net.", "TailscaleIPs": ["100.64.0.42"]},
                }),
                stderr="",
            )
        if cmd[1:3] == ["serve", "status"]:
            return SimpleNamespace(returncode=0, stdout="https://mac-mini.tail123.ts.net (tailnet only)", stderr="")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    st = tailscale_status(binary="/usr/local/bin/tailscale", runner=fake_runner)
    assert st["running"] is True
    assert st["url"] == "https://mac-mini.tail123.ts.net"
    assert st["ip"] == "100.64.0.42"

    en = enable_tailscale_serve(18765, binary="/usr/local/bin/tailscale", runner=fake_runner)
    assert en["ok"] is True and en["serve"]["active"] is True
    assert ["serve", "--bg", "http://127.0.0.1:18765"] == calls[1][1:]

    dis = disable_tailscale_serve(binary="/usr/local/bin/tailscale", runner=fake_runner)
    assert dis["ok"] is True and dis["serve"]["active"] is False
    assert all("funnel" not in [x.lower() for x in c] for c in calls)


def test_launch_agent_plist_is_valid(tmp_path):
    xml = build_launch_agent_plist(tmp_path / "Tandem.app", tmp_path / "Tandem-Server", 18765, chat="codex")
    parsed = plistlib.loads(xml)
    assert parsed["Label"] == "com.tandem.companion"
    assert parsed["RunAtLoad"] is True
    assert "KeepAlive" in parsed
    assert "tandem_brain.companion" in parsed["ProgramArguments"]
    assert "/usr/local/bin" in parsed["EnvironmentVariables"]["PATH"]


def test_persistent_devices_hash_and_revoke(tmp_path):
    devs = RemoteDevices(tmp_path)
    code = devs.ensure_pairing_code()
    assert code.startswith("tdm-")

    # Re-open from disk: code persists
    devs2 = RemoteDevices(tmp_path)
    assert devs2.ensure_pairing_code() == code

    with pytest.raises(CommandError):
        devs2.pair("wrong-code", label="Bad")

    dev, raw_session = devs2.pair(code, label="iPhone", user_agent="Safari/iOS")
    assert devs2.verify_session(raw_session)["id"] == dev["id"]

    # Raw session token must never be stored in plaintext on disk
    disk = (tmp_path / "Data" / "remote-devices.json").read_text(encoding="utf-8")
    assert raw_session not in disk

    # Revoke invalidates immediately
    devs2.revoke(dev["id"])
    assert devs2.verify_session(raw_session) is None


def test_remote_commands_rotate_and_revoke(tmp_path):
    ctrl = RemoteController(
        tmp_path,
        service_home=tmp_path / "srv",
        runner=lambda cmd, **_kw: SimpleNamespace(returncode=0, stdout="", stderr=""),
    )
    cmds = remote_commands(tmp_path, controller=ctrl)
    st = cmds["remote.status"]({})
    old_code = st["pairingCode"]
    rot = cmds["remote.rotate_code"]({})
    assert rot["pairingCode"] != old_code
    dev, _tok = ctrl.devices.pair(rot["pairingCode"], label="Work")
    rev = cmds["remote.revoke_device"]({"id": dev["id"]})
    assert rev["device"]["revoked"] is True


def test_companion_gateway_cookie_auth_and_revocation(tmp_path):
    devices = RemoteDevices(tmp_path)
    code = devices.ensure_pairing_code()
    app = gateway("http://127.0.0.1:9", "internal-brain-token", code, devices=devices, hostname="MacBook Air")
    client = TestClient(app)

    # Unauthenticated requests rejected
    assert client.get("/auth/me").status_code == 401
    assert client.get("/status").status_code == 401

    # Companion HTML loads publicly (contains login gate, no secret)
    page = client.get("/")
    assert page.status_code == 200
    assert "internal-brain-token" not in page.text
    assert code not in page.text

    # Wrong pairing code fails
    assert client.post("/auth/pair", json={"code": "nope"}).status_code == 401

    # Valid pairing code sets HttpOnly SameSite=Strict cookie
    pair_res = client.post("/auth/pair", json={"code": code, "label": "iPhone Test"})
    assert pair_res.status_code == 200
    set_cookie = pair_res.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie
    assert "samesite=strict" in set_cookie
    assert SESSION_COOKIE in set_cookie
    device_id = pair_res.json()["device"]["id"]

    # Authenticated /auth/me works via cookie
    me = client.get("/auth/me")
    assert me.status_code == 200
    assert me.json()["host"] == "MacBook Air"
    assert me.json()["device"]["id"] == device_id

    # Revoke device via endpoint -> subsequent requests fail immediately with 401
    rev = client.post(f"/remote/devices/{device_id}/revoke")
    assert rev.status_code == 200
    assert client.get("/auth/me").status_code == 401

    # Unauthenticated /bridge WebSocket closed with 4401
    with pytest.raises(Exception) as ws_exc:
        with client.websocket_connect("/bridge"):
            pass
    assert str(UNAUTHORIZED_WS) in str(ws_exc.value) or getattr(ws_exc.value, "code", None) == UNAUTHORIZED_WS


def test_enable_and_disable_manage_companion_and_caffeinate(tmp_path, monkeypatch):
    import tandem_brain.remote_host as remote_host

    monkeypatch.setattr(remote_host, "find_tailscale", lambda: "/usr/bin/tailscale")
    spawned = []

    class FakeProc:
        def __init__(self, cmd):
            self.cmd = cmd
            self.terminated = False

        def poll(self):
            return 0 if self.terminated else None

        def terminate(self):
            self.terminated = True

        def wait(self, timeout=None):
            self.terminated = True
            return 0

    def fake_spawner(cmd, **_kw):
        p = FakeProc(cmd)
        spawned.append(p)
        return p

    ctrl = RemoteController(
        tmp_path,
        service_home=tmp_path / "srv",
        port=19876,
        runner=lambda cmd, **_kw: SimpleNamespace(returncode=0, stdout="", stderr=""),
        manage_companion=True,
        spawner=fake_spawner,
    )
    st = ctrl.enable({"port": 19876})
    assert len(spawned) == 1
    assert "tandem_brain.companion" in spawned[0].cmd
    assert st["companionRunning"] is True

    ctrl.set_caffeinate(True)
    assert ctrl.status()["caffeinate"] is True
    ctrl.set_caffeinate(False)
    assert ctrl.status()["caffeinate"] is False

    ctrl.disable()
    assert spawned[0].terminated is True


def test_p506_backup_and_isolated_restore_with_sqlite(tmp_path):
    import importlib.util
    import sqlite3
    from pathlib import Path

    script = Path(__file__).resolve().parents[2] / "scripts" / "remote_backup.py"
    spec = importlib.util.spec_from_file_location("remote_backup", script)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    src = tmp_path / "src"
    src.mkdir()
    (src / "Data").mkdir()
    (src / "Data" / "note.txt").write_text("hello phase 5", encoding="utf-8")
    db = src / "Data" / "state.db"
    with sqlite3.connect(str(db)) as conn:
        conn.execute("CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT)")
        conn.execute("INSERT INTO items VALUES ('k1', 'v1')")
        conn.commit()

    backup_dir = tmp_path / "backup"
    manifest = mod.backup_workspace(src, backup_dir)
    assert manifest["fileCount"] == 2

    target = tmp_path / "restored"
    res = mod.restore_workspace(backup_dir, target)
    assert res["ok"] is True and res["restored"] == 2
    assert (target / "Data" / "note.txt").read_text(encoding="utf-8") == "hello phase 5"
    with sqlite3.connect(str(target / "Data" / "state.db")) as conn:
        assert conn.execute("SELECT val FROM items WHERE id='k1'").fetchone()[0] == "v1"


def test_p507_host_screen_watch_only_lock_and_stale_guards(tmp_path):
    from tandem_brain.screen_stream import HostScreenSession

    now = [1000.0]
    unlocked = [False]
    session = HostScreenSession(enabled=False, is_unlocked=lambda: unlocked[0], clock=lambda: now[0])

    # Disabled blocks takeover
    with pytest.raises(CommandError) as exc:
        session.set_mode("takeover", device_id="dev1")
    assert exc.value.code == "screen_disabled"

    # Enabled but locked blocks takeover
    session.set_enabled(True)
    with pytest.raises(CommandError) as exc:
        session.set_mode("takeover", device_id="dev1")
    assert exc.value.code == "host_locked"

    # Watch-only blocks input
    unlocked[0] = True
    with pytest.raises(CommandError) as exc:
        session.validate_input(device_id="dev1", event_ts=now[0])
    assert exc.value.code == "watch_only"

    # Takeover works when unlocked; stale input and other devices are blocked
    st = session.set_mode("takeover", device_id="dev1")
    assert st["mode"] == "takeover"
    assert session.validate_input(device_id="dev1", event_ts=now[0])["ok"] is True
    with pytest.raises(CommandError) as exc:
        session.validate_input(device_id="dev1", event_ts=now[0] - 5.0)
    assert exc.value.code == "stale_input"
    with pytest.raises(CommandError) as exc:
        session.validate_input(device_id="dev2", event_ts=now[0])
    assert exc.value.code == "forbidden"

    # Locking host drops takeover immediately
    unlocked[0] = False
    assert session.status()["mode"] == "watch_only"

    # HTTP endpoints reflect 423 when host locked
    devices = RemoteDevices(tmp_path)
    code = devices.ensure_pairing_code()
    app = gateway("http://127.0.0.1:9", "tok", code, devices=devices, screen=session)
    client = TestClient(app)
    client.post("/auth/pair", json={"code": code, "label": "Phone"})
    assert client.get("/remote/screen/status").status_code == 200
    assert client.post("/remote/screen/mode", json={"mode": "takeover"}).status_code == 423
    assert client.get("/remote/monitor").status_code == 503  # brain at port 9 is unreachable -> fails closed

