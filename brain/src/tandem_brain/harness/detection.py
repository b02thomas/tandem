"""Settings discovers CLI harnesses from the same workspace snapshot the runner uses."""

import asyncio
import os
import re
import shutil

from tandem_brain.errors import CommandError
from tandem_brain.workspace import load


async def _execute(argv, *, installing=None):
    if not isinstance(argv, list) or not argv or not all(isinstance(s, str) for s in argv):
        return False, ""
    try:
        process = await asyncio.create_subprocess_exec(
            *argv, env={k: v for k, v in os.environ.items() if not k.startswith("TANDEM_")},
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
    except OSError:
        return False, ""
    try:
        async with asyncio.timeout(300 if installing else 5):
            if installing:
                async for line in process.stdout:
                    # Only report package counts. Installer output may contain private paths or registry details.
                    summary = re.search(rb"(added|changed|removed) \d+ packages?", line)
                    if summary:
                        installing(summary[0].decode())
                return await process.wait() == 0, ""
            output, _ = await process.communicate()
            return process.returncode == 0, output.decode(errors="replace")
    except TimeoutError:
        return False, ""
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


def detection_commands(home, senses, publish, execute=_execute):
    cache = {}

    def manifests():
        return {h["id"]: h for h in load(home).harnesses if isinstance(h.get("detect"), dict)}

    async def detect(h):
        key, spec = h["id"], h["detect"]
        probe = spec.get("probe")
        signed_in = None
        if probe:
            if not senses or probe not in {"claude-code", "codex"}:
                status = {}
            else:
                status = await senses.call("GET", f"/harness/probe?name={probe}", {})
            installed, version, path = status.get("installed"), status.get("version"), status.get("path")
            signed_in = status.get("signedIn")
        else:
            argv = spec.get("version")
            installed, output = await execute(argv)
            match = re.search(r"\d+\.\d+\.\d+", output)
            version = match[0] if match else None
            path = shutil.which(argv[0]) if installed else None
            if installed and spec.get("login_status"):
                signed_in, _ = await execute(spec["login_status"])
        row = {
            "k": key, "n": h.get("name", key), "inst": spec.get("install", ""),
            "logo": {"claude-code": "claude-code", "codex": "codex", "gemini-cli": "gemini"}.get(key),
            "ver": (version or "Detected") if installed else None, "path": path or "",
            "login": ("Signed in" if signed_in else "Signed out") if installed and signed_in is not None else "",
        }
        cache[key] = (h, row)
        return row

    async def listing(args):
        rows = []
        for key, h in manifests().items():
            if args.get("refresh") or key not in cache or cache[key][0] != h:
                await detect(h)
            rows.append(cache[key][1])
        return rows

    def lookup(args):
        h = manifests().get(args.get("name"))
        if not h:
            raise CommandError("unknown_harness", "This harness has no detection settings")
        return h

    async def install(args):
        h = lookup(args)
        command = h["detect"].get("install")
        if not command or args.get("approved") is not True or args.get("command") != command:
            raise CommandError("approval_required", "The current install command needs approval")
        if not senses:
            raise CommandError("senses_unavailable", "Installation needs the Senses safety check")
        result = await senses.call("POST", "/harness/install-check", {"command": command})
        if not result.get("allowed"):
            raise CommandError("blocked", "This install command is not allowed")
        def progress(text):
            publish("harness", {"name": h["id"], "progress": text})
        progress("Installing…")
        ok, _ = await execute(command.split(), installing=progress)
        if not ok:
            raise CommandError("install_failed", "Installation failed or timed out")
        return await detect(h)

    return {"harness.list": listing, "harness.detect": lambda args: detect(lookup(args)), "harness.install": install}
