"""Host-side remote control for Phase 5 (Tailscale Serve, persistent device pairing, LaunchAgent, companion lifecycle)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
from typing import Any

from tandem_brain.errors import CommandError

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
TAILSCALE_CANDIDATES = (
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
)
DEFAULT_REMOTE_PORT = 18765
PLIST_LABEL = "com.tandem.companion"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def assert_loopback(host: str) -> None:
    """Hard security invariant: never bind the companion or brain outside loopback."""
    norm = str(host or "").strip().lower()
    if norm not in LOOPBACK_HOSTS:
        raise ValueError(f"Refusing non-loopback bind host {host!r}; only 127.0.0.1/localhost allowed")


def _assert_no_funnel(args: list[str]) -> None:
    """Hard security invariant: public Tailscale Funnel is permanently forbidden."""
    for token in args:
        if token.strip().lower() == "funnel":
            raise CommandError("forbidden", "Tailscale Funnel is forbidden; use private Tailscale Serve only.")


def _format_pairing_code() -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    group = lambda n: "".join(secrets.choice(alphabet) for _ in range(n))
    return f"tdm-{group(4)}-{group(4)}"


def _atomic_write(path: Path, data: bytes, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _port_listening(port: int, host: str = "127.0.0.1") -> bool:
    try:
        with socket.create_connection((host, int(port)), timeout=0.4):
            return True
    except OSError:
        return False


def find_tailscale() -> str | None:
    for candidate in TAILSCALE_CANDIDATES:
        if Path(candidate).is_file() and os.access(candidate, os.X_OK):
            return candidate
    return shutil.which("tailscale")


def default_runner(cmd: list[str], *, timeout: int = 10) -> subprocess.CompletedProcess[str]:
    _assert_no_funnel(cmd)
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)


def tailscale_status(*, binary: str | None = None, runner: Callable[..., Any] = default_runner) -> dict[str, Any]:
    ts = binary or find_tailscale()
    if not ts:
        return {"installed": False, "running": False, "dnsName": "", "url": "", "ip": "", "hostname": ""}
    try:
        proc = runner([ts, "status", "--self", "--json"], timeout=6)
    except (OSError, subprocess.SubprocessError):
        return {"installed": True, "running": False, "dnsName": "", "url": "", "ip": "", "hostname": ""}
    if proc.returncode != 0 or not (proc.stdout or "").strip():
        return {"installed": True, "running": False, "dnsName": "", "url": "", "ip": "", "hostname": ""}
    try:
        payload = json.loads(proc.stdout)
    except ValueError:
        return {"installed": True, "running": False, "dnsName": "", "url": "", "ip": "", "hostname": ""}
    state = str(payload.get("BackendState") or "")
    self_node = payload.get("Self") if isinstance(payload.get("Self"), dict) else {}
    dns_name = str(self_node.get("DNSName") or "").rstrip(".")
    ips = self_node.get("TailscaleIPs") or payload.get("TailscaleIPs") or []
    ip = str(ips[0]) if ips else ""
    hostname = str(self_node.get("HostName") or socket.gethostname())
    running = state == "Running"
    return {
        "installed": True,
        "running": running,
        "dnsName": dns_name,
        "url": f"https://{dns_name}" if dns_name else "",
        "ip": ip,
        "hostname": hostname,
    }


def tailscale_serve_status(*, binary: str | None = None, runner: Callable[..., Any] = default_runner) -> dict[str, Any]:
    ts = binary or find_tailscale()
    if not ts:
        return {"active": False, "raw": ""}
    try:
        proc = runner([ts, "serve", "status"], timeout=6)
    except (OSError, subprocess.SubprocessError):
        return {"active": False, "raw": ""}
    raw = (proc.stdout or "").strip()
    active = proc.returncode == 0 and bool(raw) and "no serve config" not in raw.lower()
    return {"active": active, "raw": raw}


def enable_tailscale_serve(
    port: int = DEFAULT_REMOTE_PORT,
    *,
    host: str = "127.0.0.1",
    binary: str | None = None,
    runner: Callable[..., Any] = default_runner,
) -> dict[str, Any]:
    assert_loopback(host)
    if not 1024 <= int(port) <= 65535:
        raise CommandError("bad_args", "Remote port must be between 1024 and 65535.")
    ts = binary or find_tailscale()
    if not ts:
        raise CommandError("tailscale_missing", "Tailscale CLI not found on this Mac.")
    cmd = [ts, "serve", "--bg", f"http://127.0.0.1:{int(port)}"]
    _assert_no_funnel(cmd)
    try:
        proc = runner(cmd, timeout=12)
    except (OSError, subprocess.SubprocessError) as exc:
        raise CommandError("tailscale_error", f"Could not enable Tailscale Serve: {exc}") from exc
    if proc.returncode != 0:
        msg = (proc.stderr or proc.stdout or "tailscale serve failed").strip()
        raise CommandError("tailscale_error", msg)
    return {"ok": True, "serve": tailscale_serve_status(binary=ts, runner=runner)}


def disable_tailscale_serve(*, binary: str | None = None, runner: Callable[..., Any] = default_runner) -> dict[str, Any]:
    ts = binary or find_tailscale()
    if not ts:
        return {"ok": True, "serve": {"active": False, "raw": ""}}
    cmd = [ts, "serve", "reset"]
    try:
        proc = runner(cmd, timeout=10)
    except (OSError, subprocess.SubprocessError) as exc:
        raise CommandError("tailscale_error", f"Could not reset Tailscale Serve: {exc}") from exc
    if proc.returncode != 0:
        msg = (proc.stderr or proc.stdout or "tailscale serve reset failed").strip()
        raise CommandError("tailscale_error", msg)
    return {"ok": True, "serve": {"active": False, "raw": ""}}


def launch_agent_path() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{PLIST_LABEL}.plist"


def build_launch_agent_plist(
    app_path: Path,
    home: Path,
    port: int = DEFAULT_REMOTE_PORT,
    *,
    chat: str | None = None,
) -> bytes:
    python_bin = app_path / "Contents" / "Resources" / "brain" / "bin" / "python3.13"
    logs_dir = Path.home() / "Library" / "Logs" / "Tandem"
    args = [
        str(python_bin),
        "-IB",
        "-m",
        "tandem_brain.companion",
        "--app",
        str(app_path),
        "--home",
        str(home),
        "--port",
        str(int(port)),
    ]
    if chat:
        args.extend(["--chat", chat])
    plist = {
        "Label": PLIST_LABEL,
        "ProgramArguments": args,
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "ThrottleInterval": 5,
        "WorkingDirectory": str(home),
        "StandardOutPath": str(logs_dir / "companion.out.log"),
        "StandardErrorPath": str(logs_dir / "companion.err.log"),
        "EnvironmentVariables": {
            "PATH": "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        },
    }
    return plistlib.dumps(plist, fmt=plistlib.FMT_XML)


class RemoteDevices:
    """Persistent, hashed pairing & per-device session store (<home>/Data/remote-devices.json)."""

    def __init__(self, home: Path):
        self.home = Path(home).expanduser().resolve()
        self.registry_path = self.home / "Data" / "remote-devices.json"
        self.code_path = self.home / "Data" / "remote-pairing"
        self._data = self._load()

    def _load(self) -> dict[str, Any]:
        if not self.registry_path.exists():
            return {"version": 1, "codeHash": "", "devices": []}
        try:
            raw = json.loads(self.registry_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                raw.setdefault("version", 1)
                raw.setdefault("codeHash", "")
                raw.setdefault("devices", [])
                return raw
        except (OSError, ValueError):
            pass
        return {"version": 1, "codeHash": "", "devices": []}

    def _save(self) -> None:
        encoded = json.dumps(self._data, indent=2, ensure_ascii=False).encode("utf-8")
        _atomic_write(self.registry_path, encoded, mode=0o600)

    def ensure_pairing_code(self) -> str:
        """Return existing owner-only pairing code if valid, else generate a new persistent one."""
        if self._data.get("codeHash") and self.code_path.exists():
            try:
                existing = self.code_path.read_text(encoding="utf-8").strip()
                if existing and hmac.compare_digest(_sha256(existing), self._data["codeHash"]):
                    return existing
            except OSError:
                pass
        return self.rotate_code()

    def rotate_code(self) -> str:
        code = _format_pairing_code()
        self._data["codeHash"] = _sha256(code)
        self._save()
        _atomic_write(self.code_path, code.encode("utf-8"), mode=0o600)
        return code

    def seed_external_code(self, code: str) -> None:
        """Allow CLI/tests to use a specific pairing code without overwriting persisted devices."""
        self._data["codeHash"] = _sha256(code.strip())
        self._save()

    def pair(self, code: str, *, label: str = "Browser", user_agent: str = "") -> tuple[dict[str, Any], str]:
        clean = str(code or "").strip()
        expected = str(self._data.get("codeHash") or "")
        if not clean or not expected or not hmac.compare_digest(_sha256(clean), expected):
            raise CommandError("unauthorized", "Ungültiger Gerätecode.")
        device_id = "dev_" + secrets.token_hex(6)
        raw_session = secrets.token_urlsafe(32)
        now = _utc_now()
        entry = {
            "id": device_id,
            "label": (label or "Browser")[:64],
            "userAgent": (user_agent or "")[:180],
            "tokenHash": _sha256(raw_session),
            "createdAt": now,
            "lastSeenAt": now,
            "revoked": False,
        }
        self._data["devices"].append(entry)
        self._save()
        return self._public_device(entry), raw_session

    def verify_session(self, raw_token: str | None) -> dict[str, Any] | None:
        if not raw_token:
            return None
        token_hash = _sha256(raw_token.strip())
        for entry in self._data.get("devices", []):
            if entry.get("revoked"):
                continue
            stored = str(entry.get("tokenHash") or "")
            if stored and hmac.compare_digest(token_hash, stored):
                entry["lastSeenAt"] = _utc_now()
                self._save()
                return self._public_device(entry)
        return None

    def verify_pairing_bearer(self, raw_code: str | None) -> bool:
        """Backwards-compatible check for Bearer <code> API clients (companion /talk)."""
        if not raw_code:
            return False
        expected = str(self._data.get("codeHash") or "")
        return bool(expected and hmac.compare_digest(_sha256(raw_code.strip()), expected))

    def revoke(self, device_id: str) -> dict[str, Any]:
        for entry in self._data.get("devices", []):
            if entry.get("id") == device_id:
                entry["revoked"] = True
                entry["revokedAt"] = _utc_now()
                self._save()
                return self._public_device(entry)
        raise CommandError("not_found", f"Unknown device {device_id}")

    def list_devices(self) -> list[dict[str, Any]]:
        return [self._public_device(entry) for entry in self._data.get("devices", [])]

    @staticmethod
    def _public_device(entry: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": entry.get("id"),
            "label": entry.get("label", "Browser"),
            "userAgent": entry.get("userAgent", ""),
            "createdAt": entry.get("createdAt"),
            "lastSeenAt": entry.get("lastSeenAt"),
            "revoked": bool(entry.get("revoked")),
        }


def service_workspace_path() -> Path:
    return Path.home() / "Tandem-Server"


class RemoteController:
    """High-level controller exposed to Desktop Settings through `remote.*` Bridge commands."""

    def __init__(
        self,
        home: Path,
        *,
        service_home: Path | None = None,
        port: int = DEFAULT_REMOTE_PORT,
        runner: Callable[..., Any] = default_runner,
        manage_companion: bool = True,
        spawner: Callable[..., Any] = subprocess.Popen,
    ):
        self.home = Path(home).expanduser().resolve()
        self.service_home = (service_home or service_workspace_path()).expanduser().resolve()
        self.port = int(port)
        self.runner = runner
        self.manage_companion = manage_companion
        self.spawner = spawner
        self.devices = RemoteDevices(self.service_home)
        self._companion_proc: Any = None
        self._caffeinate_proc: Any = None
        self._screen_stream_enabled = False

    def _default_app(self) -> Path:
        return Path("/Applications/Tandem.app")

    def _companion_running(self) -> bool:
        if self._companion_proc is not None and self._companion_proc.poll() is None:
            return True
        return _port_listening(self.port)

    def _start_companion(self) -> None:
        if not self.manage_companion or self._companion_running():
            return
        app_path = self._default_app()
        python_bin = app_path / "Contents" / "Resources" / "brain" / "bin" / "python3.13"
        if not python_bin.is_file():
            python_bin = Path(sys.executable)
        self.service_home.mkdir(parents=True, exist_ok=True, mode=0o700)
        logs_dir = Path.home() / "Library" / "Logs" / "Tandem"
        logs_dir.mkdir(parents=True, exist_ok=True)
        out_log = (logs_dir / "companion.out.log").open("a")
        err_log = (logs_dir / "companion.err.log").open("a")
        cmd = [
            str(python_bin), "-IB", "-m", "tandem_brain.companion",
            "--app", str(app_path),
            "--home", str(self.service_home),
            "--port", str(self.port),
        ]
        # Prefer Single Source of Truth live-sync when the Desktop Brain is running.
        if (self.home / "Data" / "bridge.json").is_file():
            cmd.extend(["--attach-home", str(self.home)])
        try:
            self._companion_proc = self.spawner(
                cmd,
                cwd=str(self.service_home),
                stdout=out_log,
                stderr=err_log,
                start_new_session=True,
            )
        except OSError as exc:
            raise CommandError("companion_error", f"Could not start companion service: {exc}") from exc
        finally:
            out_log.close()
            err_log.close()

    def _stop_companion(self) -> None:
        proc = self._companion_proc
        self._companion_proc = None
        if proc is None or proc.poll() is not None:
            return
        try:
            proc.terminate()
            proc.wait(timeout=4)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

    def _caffeinate_running(self) -> bool:
        return self._caffeinate_proc is not None and self._caffeinate_proc.poll() is None

    def set_caffeinate(self, enabled: bool) -> dict[str, Any]:
        if enabled:
            if not self._caffeinate_running():
                caffeinate_bin = shutil.which("caffeinate") or "/usr/bin/caffeinate"
                if Path(caffeinate_bin).is_file():
                    try:
                        # -s keeps system awake on AC power (MacBook plugged in / Mac Mini).
                        self._caffeinate_proc = self.spawner(
                            [caffeinate_bin, "-s"],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                        )
                    except OSError:
                        pass
        else:
            proc = self._caffeinate_proc
            self._caffeinate_proc = None
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()
                    proc.wait(timeout=2)
                except Exception:
                    pass
        return self.status()

    def set_screen_stream(self, enabled: bool) -> dict[str, Any]:
        self._screen_stream_enabled = bool(enabled)
        return self.status()

    def status(self) -> dict[str, Any]:
        ts = tailscale_status(runner=self.runner)
        serve = tailscale_serve_status(runner=self.runner) if ts.get("installed") else {"active": False, "raw": ""}
        code = self.devices.ensure_pairing_code()
        plist = launch_agent_path()
        return {
            "tailscale": ts,
            "serveActive": bool(serve.get("active")),
            "serveRaw": serve.get("raw", ""),
            "companionRunning": self._companion_running(),
            "port": self.port,
            "url": ts.get("url") or f"http://127.0.0.1:{self.port}",
            "serviceHome": str(self.service_home),
            "pairingCode": code,
            "devices": self.devices.list_devices(),
            "autostart": plist.exists(),
            "caffeinate": self._caffeinate_running(),
            "screenStream": self._screen_stream_enabled,
            "funnelBlocked": True,
        }

    def enable(self, args: dict[str, Any] | None = None) -> dict[str, Any]:
        port = int((args or {}).get("port") or self.port)
        assert_loopback("127.0.0.1")
        self.port = port
        self._start_companion()
        enable_tailscale_serve(port, runner=self.runner)
        return self.status()

    def disable(self) -> dict[str, Any]:
        disable_tailscale_serve(runner=self.runner)
        self._stop_companion()
        return self.status()

    def rotate_code(self) -> dict[str, Any]:
        code = self.devices.rotate_code()
        return {"pairingCode": code, "status": self.status()}

    def revoke_device(self, device_id: str) -> dict[str, Any]:
        dev = self.devices.revoke(device_id)
        return {"device": dev, "status": self.status()}

    def _launchctl(self, action: str, plist: Path) -> None:
        if os.uname().sysname != "Darwin":
            return
        domain = f"gui/{os.getuid()}"
        try:
            if action == "load":
                subprocess.run(["launchctl", "bootout", domain, str(plist)], check=False, capture_output=True, timeout=5)
                subprocess.run(["launchctl", "bootstrap", domain, str(plist)], check=False, capture_output=True, timeout=5)
            elif action == "unload":
                subprocess.run(["launchctl", "bootout", domain, str(plist)], check=False, capture_output=True, timeout=5)
        except (OSError, subprocess.SubprocessError):
            pass

    def set_autostart(self, enabled: bool) -> dict[str, Any]:
        plist = launch_agent_path()
        if enabled:
            data = build_launch_agent_plist(self._default_app(), self.service_home, self.port)
            _atomic_write(plist, data, mode=0o644)
            self._launchctl("load", plist)
        else:
            self._launchctl("unload", plist)
            try:
                plist.unlink()
            except FileNotFoundError:
                pass
        return self.status()


def remote_commands(home: Path, *, controller: RemoteController | None = None) -> dict[str, Callable[[dict[str, Any]], Any]]:
    ctrl = controller or RemoteController(home)
    return {
        "remote.status": lambda _args: ctrl.status(),
        "remote.enable": lambda args: ctrl.enable(args),
        "remote.disable": lambda _args: ctrl.disable(),
        "remote.rotate_code": lambda _args: ctrl.rotate_code(),
        "remote.revoke_device": lambda args: ctrl.revoke_device(str(args.get("id") or "")),
        "remote.set_autostart": lambda args: ctrl.set_autostart(bool(args.get("enabled"))),
        "remote.set_caffeinate": lambda args: ctrl.set_caffeinate(bool(args.get("enabled"))),
        "remote.set_screen_stream": lambda args: ctrl.set_screen_stream(bool(args.get("enabled"))),
    }
