"""Pure, in-process safety policy engine backed by tandem/shared/safety_rules.json.

Every command, path, host, and environment check returns an explicit Verdict without
performing network calls or mutating global state.
"""

from __future__ import annotations

import ipaddress
import json
import os
import posixpath
import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

Level = Literal["safe", "ask", "block"]
ProfileName = Literal["strict", "workspace", "devbox", "direct"]
NetworkMode = Literal["none", "allowlist", "ask", "direct"]

_DEFAULT_RULES_PATH = Path(__file__).resolve().parents[4] / "shared" / "safety_rules.json"
_SHELL_WRAPPERS = frozenset({"command", "builtin", "exec", "nohup", "time", "nice", "caffeinate", "env", "xargs", "stdbuf"})
_SHELLS = frozenset({"sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "python", "python3", "node", "perl", "ruby", "php", "osascript", "powershell", "pwsh", "cmd"})
_PRIVATE_HOST_RE = re.compile(r"^(localhost|.*\.local|.*\.internal|0\.0\.0\.0)$", re.IGNORECASE)
_ENV_ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
_FORK_BOMB_RE = re.compile(r":\s*\(\s*\)\s*\{.*:\s*\|\s*:.*\}")
_PIPE_TO_SHELL_RE = re.compile(r"\b(curl|wget|fetch)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da|k|fi)?sh\b|\bbase64\s+(-d|--decode|-D)\b[^|]*\|\s*(ba|z)?sh\b", re.IGNORECASE)
_CREDENTIAL_CMD_RE = re.compile(
    r"\bsecurity\s+(find-(generic|internet)-password|dump-keychain|export|delete-keychain|unlock-keychain|set-keychain|add-trusted-cert|authorizationdb)\b"
    r"|\bsecret-tool\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Verdict:
    level: Level
    reason: str = ""
    tier: int = 1  # 1 = auto, 2 = approval card, 3 = hard block
    rule: str = ""


@dataclass(frozen=True)
class SandboxProfile:
    name: ProfileName
    network: NetworkMode
    allow_domains: frozenset[str] = frozenset()
    allow_writes: bool = True


@lru_cache(maxsize=4)
def _load_rules_cached(rules_path: str) -> dict[str, Any]:
    with open(rules_path, encoding="utf-8") as fh:
        return json.load(fh)


def load_rules(path: Path | None = None) -> dict[str, Any]:
    """Load the shared declarative safety rules JSON."""
    target = Path(path).resolve() if path is not None else _DEFAULT_RULES_PATH
    return _load_rules_cached(str(target))


def _default_allow_domains() -> frozenset[str]:
    return frozenset(str(d).lower() for d in load_rules().get("default_allow_domains", ()))


PROFILES: dict[ProfileName, SandboxProfile] = {
    "strict": SandboxProfile(name="strict", network="none", allow_domains=frozenset(), allow_writes=False),
    "workspace": SandboxProfile(name="workspace", network="none", allow_domains=frozenset(), allow_writes=True),
    "devbox": SandboxProfile(name="devbox", network="allowlist", allow_domains=_default_allow_domains(), allow_writes=True),
    "direct": SandboxProfile(name="direct", network="direct", allow_domains=frozenset(), allow_writes=True),
}


def profile_for(
    name: str | None,
    *,
    network: NetworkMode | None = None,
    allow_domains: tuple[str, ...] | frozenset[str] | None = None,
) -> SandboxProfile:
    """Resolve a SandboxProfile by name, with optional explicit network overrides."""
    key: ProfileName = name if name in PROFILES else "workspace"  # type: ignore[assignment]
    base = PROFILES[key]
    if network is None and allow_domains is None:
        return base
    return SandboxProfile(
        name=base.name,
        network=network or base.network,
        allow_domains=frozenset(d.lower().lstrip(".") for d in allow_domains) if allow_domains is not None else base.allow_domains,
        allow_writes=base.allow_writes,
    )


def _compiled_regexes(key: str) -> tuple[re.Pattern[str], ...]:
    rules = load_rules()
    return tuple(re.compile(p, re.IGNORECASE) for p in rules.get(key, ()))


def _slash(p: str) -> str:
    return p.replace("\\", "/")


def _fold_case(p: str) -> str:
    return unicodedata.normalize("NFD", p).lower().replace("\u017f", "s")


def _normalize_path(raw: str, home: str, cwd: str) -> str:
    s = _slash(raw).strip()
    h = _slash(home).rstrip("/")
    c = _slash(cwd).rstrip("/")
    if s == "~":
        abs_p = h
    elif s.startswith("~/"):
        abs_p = posixpath.join(h, s[2:])
    elif s.startswith("/") or re.match(r"^[a-zA-Z]:/", s):
        abs_p = s
    else:
        abs_p = posixpath.join(c, s)
    return posixpath.normpath(abs_p)


def _both_paths(abs_p: str) -> tuple[str, ...]:
    try:
        real = _slash(os.path.realpath(abs_p))
    except OSError:
        return (abs_p,)
    return (abs_p,) if real == abs_p else (abs_p, real)


def _rel_to_home(abs_p: str, home: str) -> str:
    h = _slash(home).rstrip("/")
    if abs_p == h:
        return ""
    return abs_p[len(h) + 1 :] if abs_p.startswith(h + "/") else abs_p


def _matches_any_path(raw: str, patterns: tuple[re.Pattern[str], ...], home: str, cwd: str) -> bool:
    norm = _normalize_path(raw, home, cwd)
    for candidate in _both_paths(norm):
        rel = _rel_to_home(candidate, home)
        if any(pat.search(rel) or pat.search(candidate) for pat in patterns):
            return True
    return False


SECRET_CATEGORIES = frozenset({"ssh", "aws", "keychains", "env", "sources"})
_SECRET_CATEGORY_PATTERNS: dict[str, tuple[re.Pattern[str], ...]] = {
    "ssh": (
        re.compile(r"(^|/)\.ssh(/|$)", re.IGNORECASE),
        re.compile(r"(^|/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$", re.IGNORECASE),
    ),
    "aws": (re.compile(r"(^|/)\.aws(/|$)", re.IGNORECASE),),
    "keychains": (re.compile(r"(^|/)Library/Keychains(/|$)", re.IGNORECASE),),
    "env": (re.compile(r"(^|/)\.env(\.[\w-]+)?$", re.IGNORECASE),),
}


def _secret_allowed(raw: str, home: str, cwd: str, allow_secrets: frozenset[str]) -> bool:
    if not allow_secrets:
        return False
    norm = _normalize_path(raw, home, cwd)
    for cat in allow_secrets:
        pats = _SECRET_CATEGORY_PATTERNS.get(cat)
        if not pats:
            continue
        for candidate in _both_paths(norm):
            rel = _rel_to_home(candidate, home)
            if any(pat.search(rel) or pat.search(candidate) for pat in pats):
                return True
    return False


def is_secret_path(path: Path | str, *, home: Path | str | None = None, allow_secrets: Iterable[str] | frozenset[str] = ()) -> bool:
    """Return True if `path` (or its resolved symlink target) matches any protected secret path rule."""
    home_s = _slash(str(Path(home).expanduser() if home is not None else Path.home())).rstrip("/")
    allowed = frozenset(str(c).lower() for c in allow_secrets if str(c).lower() in SECRET_CATEGORIES)
    if _secret_allowed(str(path), home_s, home_s, allowed):
        return False
    return _matches_any_path(str(path), _compiled_regexes("secret_paths"), home_s, home_s)


def _in_read_only(raw: str, home: str, cwd: str, read_only_roots: tuple[Path, ...]) -> bool:
    if not read_only_roots:
        return False
    norm = _normalize_path(raw, home, cwd)
    candidates = tuple(_fold_case(p) for p in _both_paths(norm))
    ro_names = frozenset(_fold_case(n) for n in load_rules().get("read_only_names", ("sources", "_raw")))
    for root in read_only_roots:
        r_str = _slash(str(root)).rstrip("/")
        for r in tuple(_fold_case(p) for p in _both_paths(r_str)):
            for c in candidates:
                if c == r or c.startswith(r + "/"):
                    return True
                if c.startswith(r + "/"):
                    rest = c[len(r) + 1 :].split("/")
                    if any(seg in ro_names for seg in rest):
                        return True
    # Also guard any literal sources/ or _raw/ segment inside the target path
    for c in candidates:
        parts = c.split("/")
        if any(part in ro_names for part in parts):
            for root in read_only_roots:
                r_folded = _fold_case(_slash(str(root)).rstrip("/"))
                if c.startswith(r_folded + "/"):
                    return True
    return False


def _split_command(cmd: str) -> list[tuple[str, bool]] | None:
    """Split shell command on ; && || | & and newlines outside quotes. Returns None on unbalanced quotes."""
    parts: list[tuple[str, bool]] = []
    cur: list[str] = []
    quote: str | None = None
    i = 0
    pipe_in = False
    n = len(cmd)
    while i < n:
        ch = cmd[i]
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = None
            elif ch == "\\" and quote == '"' and i + 1 < n:
                i += 1
                cur.append(cmd[i])
            i += 1
            continue
        if ch == "\\" and i + 1 < n:
            cur.append(ch)
            i += 1
            cur.append(cmd[i])
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            cur.append(ch)
            i += 1
            continue
        if ch == "&" and ((i > 0 and cmd[i - 1] in (">", "<")) or (i + 1 < n and cmd[i + 1] == ">")):
            cur.append(ch)
            i += 1
            continue
        if ch in (";", "\n", "|", "&"):
            seg = "".join(cur).strip()
            if seg:
                parts.append((seg, pipe_in))
            cur = []
            if ch in ("|", "&") and i + 1 < n and cmd[i + 1] == ch:
                i += 2
                pipe_in = False
            elif ch == "|":
                pipe_in = True
                i += 1
            else:
                pipe_in = False
                i += 1
            continue
        cur.append(ch)
        i += 1
    if quote is not None:
        return None
    tail = "".join(cur).strip()
    if tail:
        parts.append((tail, pipe_in))
    return parts


def _words(segment: str) -> list[str]:
    tokens = re.findall(r'"(?:\\.|[^"])*"|\'[^\']*\'|\S+', segment)
    out: list[str] = []
    for tok in tokens:
        if len(tok) >= 2 and tok[0] == tok[-1] and tok[0] in ('"', "'"):
            out.append(tok[1:-1])
        else:
            out.append(tok)
    return out


def _program(ws: list[str]) -> tuple[str, list[str], bool]:
    i = 0
    assigns = False
    while i < len(ws) and _ENV_ASSIGN_RE.match(ws[i]):
        i += 1
        assigns = True
    while i < len(ws) and posixpath.basename(_slash(ws[i])) in _SHELL_WRAPPERS:
        i += 1
        while i < len(ws) and ws[i].startswith("-"):
            i += 1
        while i < len(ws) and _ENV_ASSIGN_RE.match(ws[i]):
            i += 1
            assigns = True
    if i >= len(ws):
        return "", [], assigns
    name = _slash(ws[i]).split("/")[-1]
    name = re.sub(r"\.(exe|com|bat|cmd)$", "", name, flags=re.IGNORECASE).lower()
    return name, ws[i + 1 :], assigns


def _verdict_rank(level: Level) -> int:
    return {"safe": 0, "ask": 1, "block": 2}[level]


def _worse(a: Verdict, b: Verdict) -> Verdict:
    return b if _verdict_rank(b.level) > _verdict_rank(a.level) else a


def _check_segment(
    segment: str,
    pipe_in: bool,
    home: str,
    cwd: str,
    read_only_roots: tuple[Path, ...],
    rules: dict[str, Any],
    allow_secrets: frozenset[str] = frozenset(),
) -> Verdict:
    ws = _words(segment)
    name, args, assigns = _program(ws)
    if not name:
        return Verdict("safe", tier=1, rule="empty_segment")

    blocked_programs: Mapping[str, str] = rules.get("blocked_programs", {})
    if name in blocked_programs:
        return Verdict("block", f"`{name}` {blocked_programs[name]}.", tier=3, rule=f"blocked_program:{name}")

    joined = " ".join(args)
    if pipe_in and name in _SHELLS:
        return Verdict("block", f"Piping into `{name}` runs unchecked code.", tier=3, rule="pipe_to_shell")

    if _CREDENTIAL_CMD_RE.search(f"{name} {joined}") and "keychains" not in allow_secrets:
        return Verdict("block", "Accessing saved passwords or keychains is blocked.", tier=3, rule="credential_cmd")

    if name == "dd" and re.search(r"\bof=", joined):
        return Verdict("block", "`dd` writing to a file or disk is blocked.", tier=3, rule="blocked_dd")

    if name in ("rm", "rmdir", "unlink"):
        recursive = bool(re.search(r"(^|\s)-[a-zA-Z]*[rR]|--recursive", joined))
        targets = [a for a in args if not a.startswith("-")]
        for t in targets:
            abs_t = _normalize_path(t.rstrip("/*") or "/", home, cwd)
            if t in ("/", "~", "~/", "$HOME", "${HOME}", "..", "../", "*") or abs_t in ("/", home.rstrip("/")) or posixpath.dirname(abs_t) == "/":
                return Verdict("block", f"`{name}` targeting {t} would delete too much.", tier=3, rule="broad_rm")
            if _in_read_only(t, home, cwd, read_only_roots) and "sources" not in allow_secrets:
                return Verdict("block", "That is raw evidence in your second brain, so it is read-only.", tier=3, rule="read_only_rm")
        return Verdict("ask", "This deletes files or folders." if recursive else "This deletes files.", tier=2, rule="rm")

    secret_patterns = _compiled_regexes("secret_paths")
    for a in args:
        if "/" in a or "~" in a or a.startswith("."):
            val = a.split("=", 1)[1] if (a.startswith("-") and "=" in a) else a
            if re.match(r"^[a-zA-Z]+://", val):
                continue
            if _matches_any_path(val, secret_patterns, home, cwd) and not _secret_allowed(val, home, cwd, allow_secrets):
                return Verdict("block", f"{val} holds passwords or keys, so access is blocked.", tier=3, rule="secret_path")

    # Tier 2: package / tool installs & remote git push require explicit approval
    for pat in _compiled_regexes("ask_install_patterns"):
        if pat.search(f"{name} {joined}"):
            return Verdict("ask", f"Approve `{name} {joined[:80]}`?", tier=2, rule="install_or_push")

    read_only_programs = frozenset(rules.get("safe_read_only_programs", ()))
    sub_rules: Mapping[str, str] = rules.get("safe_subcommands", {})

    if name in sub_rules:
        if re.search(sub_rules[name], joined.strip()):
            if assigns:
                return Verdict("ask", "Setting environment variables can change what that program runs.", tier=2, rule="env_assign")
            return Verdict("safe", tier=1, rule=f"safe_subcommand:{name}")
        return Verdict("ask", f"Confirm `{name}` subcommand.", tier=2, rule=f"ask_subcommand:{name}")

    if name in read_only_programs:
        if assigns:
            return Verdict("ask", "Setting environment variables can change what that program runs.", tier=2, rule="env_assign")
        if name == "find" and re.search(r"\s-(delete|exec|execdir|ok|okdir|fprint\w*)\b", " " + joined):
            return Verdict("ask", "`find` here also changes or runs things.", tier=2, rule="find_exec")
        return Verdict("safe", tier=1, rule=f"read_only:{name}")

    if name in ("eval", "source", "."):
        return Verdict("ask", f"Confirm `{name}` command.", tier=2, rule="shell_eval")

    if name in _SHELLS and re.search(r"(^|\s)-(c|e)\b", joined):
        return Verdict("ask", f"Confirm inline `{name}` execution.", tier=2, rule="inline_shell")

    return Verdict("ask", f"Confirm `{name}` command.", tier=2, rule="default_ask")


def evaluate_command(
    command: str,
    cwd: Path | str,
    *,
    home: Path | str,
    read_only_roots: tuple[Path, ...] = (),
    profile: SandboxProfile | None = None,
    allow_secrets: Iterable[str] | frozenset[str] = (),
) -> Verdict:
    """Classify a shell command into safe (tier 1), ask (tier 2), or block (tier 3)."""
    s = str(command or "").strip()
    if not s:
        return Verdict("block", "That command is empty.", tier=3, rule="empty")
    if _FORK_BOMB_RE.search(s):
        return Verdict("block", "That is a fork bomb.", tier=3, rule="fork_bomb")
    if _PIPE_TO_SHELL_RE.search(s):
        return Verdict("block", "Downloading and piping directly into a shell is blocked.", tier=3, rule="pipe_to_shell")

    parts = _split_command(s)
    if parts is None:
        return Verdict("ask", "Unbalanced quoting; approval required.", tier=2, rule="unbalanced_quotes")

    home_s = _slash(str(home)).rstrip("/")
    cur_cwd = _normalize_path(str(cwd), home_s, home_s)
    rules = load_rules()
    overall = Verdict("safe", tier=1, rule="safe")

    allowed_set = frozenset(str(c).lower() for c in allow_secrets if str(c).lower() in SECRET_CATEGORIES)
    for seg, pipe_in in parts:
        v = _check_segment(seg, pipe_in, home_s, cur_cwd, read_only_roots, rules, allow_secrets=allowed_set)
        if v.level == "block":
            return v
        overall = _worse(overall, v)

        ws = _words(seg)
        if ws and ws[0] == "cd":
            target = ws[1] if len(ws) > 1 else "~"
            if any(ch in target for ch in ("$", "`", "*", "?")):
                overall = _worse(overall, Verdict("ask", "Dynamic directory change requires approval.", tier=2, rule="dynamic_cd"))
            else:
                cur_cwd = _normalize_path(target, home_s, cur_cwd)

    if overall.level == "safe" and ("$(" in s or "`" in s):
        overall = Verdict("ask", "Command substitution requires approval.", tier=2, rule="substitution")

    if profile is not None and not profile.allow_writes and overall.level == "safe":
        # In strict read-only mode, any redirect to a file outside /dev/null asks
        if re.search(r">{1,2}\s*(?!/dev/null\b)", s):
            return Verdict("ask", "Strict read-only profile does not allow file redirects.", tier=2, rule="strict_redirect")

    return overall


def is_private_address(ip: str) -> bool:
    """Return True if `ip` is loopback, private/RFC1918, link-local, multicast, or reserved."""
    raw = str(ip or "").strip().strip("[]").split("%", 1)[0]
    if not raw:
        return True
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return bool(
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def evaluate_host(
    host: str,
    *,
    profile: SandboxProfile,
    resolved_ips: tuple[str, ...] = (),
) -> Verdict:
    """Evaluate whether an outbound host is permitted under `profile` (SSRF-safe)."""
    cleaned = str(host or "").strip().lower().strip("[]").rstrip(".")
    if not cleaned:
        return Verdict("block", "Empty destination host.", tier=3, rule="empty_host")

    if profile.network == "none":
        return Verdict("block", f"Network disabled by `{profile.name}` profile.", tier=3, rule="network_none")

    if _PRIVATE_HOST_RE.match(cleaned):
        return Verdict("block", f"{cleaned} is a local or internal address.", tier=3, rule="ssrf_host")

    try:
        ipaddress.ip_address(cleaned)
        if is_private_address(cleaned):
            return Verdict("block", f"{cleaned} is a private or reserved IP.", tier=3, rule="ssrf_ip")
    except ValueError:
        pass

    for ip in resolved_ips:
        if is_private_address(ip):
            return Verdict("block", f"{cleaned} resolves to private/local IP {ip}.", tier=3, rule="ssrf_dns")

    if profile.network == "direct":
        return Verdict("safe", tier=1, rule="network_direct")

    if profile.network == "allowlist":
        for allowed in profile.allow_domains:
            norm = allowed.lower().lstrip(".").rstrip(".")
            if cleaned == norm or cleaned.endswith("." + norm):
                return Verdict("safe", tier=1, rule="domain_allowlist")
        return Verdict("block", f"{cleaned} is not in the `{profile.name}` domain allowlist.", tier=3, rule="domain_denied")

    # profile.network == "ask"
    for allowed in profile.allow_domains:
        norm = allowed.lower().lstrip(".").rstrip(".")
        if cleaned == norm or cleaned.endswith("." + norm):
            return Verdict("safe", tier=1, rule="domain_allowlist")
    return Verdict("ask", f"Allow outbound connection to {cleaned}?", tier=2, rule="domain_ask")


def sanitize_env(env: Mapping[str, str], *, keep: frozenset[str] = frozenset()) -> dict[str, str]:
    """Strip secret-bearing environment variables and apply GIT_SAFE defaults."""
    rules = load_rules()
    prefixes = tuple(str(p).upper() for p in rules.get("secret_env_prefixes", ()))
    suffixes = tuple(str(s).upper() for s in rules.get("secret_env_suffixes", ()))
    keep_upper = frozenset(k.upper() for k in keep)

    cleaned: dict[str, str] = {}
    for k, v in env.items():
        ku = k.upper()
        if ku in keep_upper:
            cleaned[k] = v
            continue
        if any(ku.startswith(p) for p in prefixes) or any(ku.endswith(s) for s in suffixes):
            continue
        cleaned[k] = v

    for k, v in rules.get("git_safe_env", {}).items():
        cleaned[str(k)] = str(v)
    return cleaned
