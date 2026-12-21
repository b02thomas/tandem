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


# Which model providers (the part of a senses model id before the first ":") a harness can run (§18). Data, not a
# branch: a harness folder may list its own with `providers = [...]` in HARNESS.toml; without either it takes all.
HARNESS_PROVIDERS = {"claude-code": ("claude", "anthropic"), "codex": ("openai",), "gemini-cli": ("gemini", "gemini-api", "google")}


def models_for(harness, models):
    """The models from senses' /v1/models that `harness` can use. A harness-only route (Claude by subscription runs
    only in claude-code) belongs to that harness alone."""
    adapter = harness.get("adapter") or harness["id"]
    declared = harness.get("providers")
    providers = tuple(declared) if isinstance(declared, list) and all(isinstance(item, str) for item in declared) else HARNESS_PROVIDERS.get(adapter)
    result = []
    for model in models:
        model_id = model.get("id") if isinstance(model, dict) else None
        if not isinstance(model_id, str) or ":" not in model_id:
            continue
        only = model.get("harnessOnly")
        if only and only not in {harness["id"], adapter}:
            continue
        provider = model_id.split(":", 1)[0]
        if providers is not None and provider not in providers:
            continue
        result.append({"id": model_id, "name": model.get("name") or model_id, "provider": provider})
    return result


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
        if installed and probe == "claude-code" and status.get("systemSignedIn") is not None:
            system = "Signed in" if status["systemSignedIn"] else "Signed out"
            row["login"] = f"System CLI: {system} · Tandem: {row['login'] or 'Unknown'}"
        if probe == "claude-code" and status.get("profile") == "system":
            row["systemProfile"] = True
            row["login"] = "System CLI · " + (row["login"] or "Unknown")
        if signed_in is not None:
            row["signedIn"] = signed_in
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

    async def models(args):
        harness = next((h for h in load(home).harnesses if h["id"] == args.get("harness") and not h.get("error")), None)
        if harness is None:
            raise CommandError("unknown_harness", "There is no such harness folder under Harnesses/")
        data = await senses.call("GET", "/v1/models", {}) if senses else {}
        return models_for(harness, data.get("data", []) if isinstance(data, dict) else [])

    return {"harness.list": listing, "harness.detect": lambda args: detect(lookup(args)), "harness.install": install, "harness.models": models}
