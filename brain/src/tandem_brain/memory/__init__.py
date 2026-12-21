"""Append-only notes, searchable topic files, and a reviewable dream pass."""

from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from tandem_brain.errors import CommandError

TOOL_SCHEMAS = [
    {
        "name": "memory.note",
        "description": "Save a durable memory note with its source.",
        "inputSchema": {
            "type": "object",
            "properties": {"text": {"type": "string"}, "source": {"type": "string"}},
            "required": ["text", "source"],
            "additionalProperties": False,
        },
    },
    {
        "name": "memory.recall",
        "description": "Search saved memory notes and topic files.",
        "inputSchema": {
            "type": "object",
            "properties": {"query": {"type": "string"}, "scope": {"type": "string"}},
            "required": ["query"],
            "additionalProperties": False,
        },
    },
]


def _slug(text: str) -> str:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return "-".join(words[:4]) or "notes"


def _key(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def _blocks(text: str) -> list[dict[str, Any]]:
    out = []
    parts = re.split(r"(?m)^<!-- memory:([a-f0-9-]+) -->\s*$", text)
    for i in range(1, len(parts), 2):
        ident, body = parts[i], parts[i + 1].strip()
        lines = body.splitlines()
        if lines and lines[0].startswith(("Source: ", "Sources: ")):
            source = lines.pop(0).split(": ", 1)[1].strip()
        else:
            source = "unknown"
        content = "\n".join(lines).strip()
        if content:
            out.append({"id": ident, "text": content, "sources": [part.strip() for part in source.split(",") if part.strip()] or ["unknown"]})
    return out


class Memory:
    def __init__(self, root: str | Path, store: Any = None, dream_hook: Callable[[], Any] | None = None, dream_model: Callable[[], tuple[str | None, str | None]] | None = None):
        self.root = Path(root).expanduser().resolve()
        self.base = self.root / "Memory"
        self.buffer = self.base / "buffer.md"
        self.topics = self.base / "topics"
        self.dreams = self.base / "dreams"
        self.store = store
        self.dream_hook = dream_hook
        self.dream_model = dream_model
        self.last_dream_model: str | None = None
        self.base.mkdir(parents=True, exist_ok=True)
        self.topics.mkdir(parents=True, exist_ok=True)
        self.dreams.mkdir(parents=True, exist_ok=True)
        self.style = self.base / "style"
        self.style.mkdir(parents=True, exist_ok=True)
        self.active_goals = self.base / "active_goals.md"
        self.dream_llm: Callable[[str], Any] | None = None

    def note(self, text: str, source: str) -> str:
        text, source = str(text).strip(), str(source).strip()
        if not text or not source:
            raise CommandError("bad_memory", "memory.note needs non-empty text and source")
        ident = uuid.uuid4().hex
        with self.buffer.open("a", encoding="utf-8") as f:
            f.write(f"\n<!-- memory:{ident} -->\nSource: {source.replace(chr(10), ' ')}\n{text}\n")
        self._index(ident, self.buffer, "buffer", f"{text} Source: {source}")
        return ident

    def recall(self, query: str, scope: str | None = None) -> list[dict[str, Any]]:
        query = str(query).strip()
        if not query:
            raise CommandError("bad_memory", "memory.recall needs a query")
        results: dict[str, dict[str, Any]] = {}
        if self.store:
            try:
                for hit in self.store.search(query, limit=50):
                    if hit["entity"] != "memory_index":
                        continue
                    row = self.store.read({"entity": "memory_index", "id": hit["id"]})
                    if row and (scope is None or row[0]["scope"] == scope):
                        results[row[0]["path"] + "#" + row[0]["id"]] = row[0]
            except Exception:
                pass
        needle = _key(query)
        for path in [self.buffer, *sorted(self.topics.glob("*.md"))]:
            try:
                contents = path.read_text(encoding="utf-8")
            except OSError:
                continue
            for block in _blocks(contents):
                if needle in _key(block["text"]):
                    item = {"id": block["id"], "path": str(path.relative_to(self.root)), "scope": "buffer" if path == self.buffer else "topic", "text": block["text"], "sources": block["sources"]}
                    if scope is None or item["scope"] == scope:
                        results[item["path"] + "#" + item["id"]] = item
        return list(results.values())

    async def dream(self) -> dict[str, Any]:
        """Merge a captured buffer prefix; notes added while the dream runs stay in the buffer."""
        if self.dream_model:
            model_id, _notice = self.dream_model()
            self.last_dream_model = model_id
        before = self.buffer.read_text(encoding="utf-8") if self.buffer.exists() else ""
        captured = _blocks(before)
        if self.dream_hook:
            result = self.dream_hook()
            if hasattr(result, "__await__"):
                await result
        groups: dict[str, dict[str, Any]] = {}
        for topic_file in self.topics.glob("*.md"):
            for block in _blocks(topic_file.read_text(encoding="utf-8")):
                key = _key(block["text"])
                prior = groups.get(key)
                if prior:
                    prior["sources"].update(block["sources"])
                else:
                    groups[key] = {"text": block["text"], "sources": set(block["sources"]), "ids": {block["id"]}, "slug": topic_file.stem}
        merged = 0
        for block in captured:
            key = _key(block["text"])
            if key in groups:
                groups[key]["sources"].update(block["sources"])
                groups[key]["ids"].add(block["id"])
            else:
                groups[key] = {"text": block["text"], "sources": set(block["sources"]), "ids": {block["id"]}, "slug": _slug(block["text"])}
            merged += 1
        by_slug: dict[str, list[dict[str, Any]]] = {}
        for group in groups.values():
            by_slug.setdefault(group["slug"], []).append(group)
        for item in captured:
            self._delete_index(item["id"])
        for slug, entries in by_slug.items():
            path = self.topics / f"{slug}.md"
            entries.sort(key=lambda item: _key(item["text"]))
            path.write_text("\n".join(f"<!-- memory:{sorted(item['ids'])[0]} -->\nSources: {', '.join(sorted(item['sources']))}\n{item['text']}" for item in entries) + "\n", encoding="utf-8")
            for item in entries:
                ident = sorted(item["ids"])[0]
                self._index(ident, path, "topic", f"{item['text']} Sources: {', '.join(sorted(item['sources']))}")
        # Rewrite the current buffer, removing only IDs captured at the beginning.
        consumed = {item["id"] for item in captured}
        current = self.buffer.read_text(encoding="utf-8") if self.buffer.exists() else ""
        remaining = [item for item in _blocks(current) if item["id"] not in consumed]
        self.buffer.write_text("\n".join(f"<!-- memory:{item['id']} -->\nSource: {item['sources'][0]}\n{item['text']}" for item in remaining) + ("\n" if remaining else ""), encoding="utf-8")
        date = datetime.now().astimezone().date().isoformat()
        report = self.dreams / f"{date}.md"
        report.write_text(f"# Dream {date}\n\n## Approve\n\nReview the merged entries in `../topics/`.\n\n## Reject\n\nRemove any entry that should not be kept.\n\nMerged notes: {merged}\n", encoding="utf-8")
        conflicts = self._detect_conflicts(captured, groups)
        if self.dream_llm is not None and captured:
            try:
                await self._llm_enrich_dream(captured)
            except Exception:
                pass
        return {"merged": merged, "remaining": len(remaining), "review": str(report), "conflicts": len(conflicts)}

    def _detect_conflicts(self, captured: list[dict[str, Any]], groups: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        """Detect simple factual preference/setting contradictions and stage reviewable conflict diffs (T30.3)."""
        created: list[dict[str, Any]] = []
        existing_by_prefix: dict[str, str] = {}
        for g in groups.values():
            text = g["text"]
            m = re.match(r"^([A-Za-zÄÖÜäöüß0-9 _-]{3,40}?)\s*(?::|ist|is|=)\s*(.+)$", text)
            if m:
                existing_by_prefix[_key(m.group(1))] = text
        for item in captured:
            text = item["text"]
            m = re.match(r"^([A-Za-zÄÖÜäöüß0-9 _-]{3,40}?)\s*(?::|ist|is|=)\s*(.+)$", text)
            if not m:
                continue
            pref = _key(m.group(1))
            prior = existing_by_prefix.get(pref)
            if prior and _key(prior) != _key(text):
                created.append(self.propose_conflict_diff(m.group(1), prior, text, item["sources"][0]))
        return created

    async def _llm_enrich_dream(self, captured: list[dict[str, Any]]) -> None:
        """Optional lightweight LLM classification into semantic/episodic/procedural buckets (T30.3)."""
        if self.dream_llm is None:
            return
        joined = "\n".join(f"- [{c['sources'][0]}] {c['text']}" for c in captured[:25])
        prompt = (
            "Classify these personal memory notes into JSON with keys "
            "'semantic' (lasting facts/preferences), 'episodic' (deadlines/commitments), "
            "and 'procedural' (work rules). Keep items short, omit secrets.\n" + joined
        )
        res = self.dream_llm(prompt)
        if hasattr(res, "__await__"):
            res = await res
        if isinstance(res, str) and res.strip():
            m = re.search(r"\{.*\}", res, re.S)
            if m:
                parsed = json.loads(m.group(0))
                if isinstance(parsed, dict):
                    goals = parsed.get("episodic")
                    if isinstance(goals, list) and goals:
                        self.update_active_goals([str(g) for g in goals if str(g).strip()])

    def update_active_goals(self, goals: list[str]) -> str:
        """Persist current active goals / commitments in Memory/active_goals.md (T30.2/T30.4)."""
        clean = [str(g).strip() for g in goals if str(g).strip()]
        existing_lines: list[str] = []
        if self.active_goals.is_file():
            for line in self.active_goals.read_text(encoding="utf-8").splitlines():
                s = line.strip()
                if s.startswith("- "):
                    existing_lines.append(s[2:].strip())
        merged = list(dict.fromkeys([*existing_lines, *clean]))[-25:]
        stamp = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
        body = f"# Active Goals & Commitments\n_Updated {stamp}_\n\n" + "\n".join(f"- {g}" for g in merged) + ("\n" if merged else "")
        self.active_goals.write_text(body, encoding="utf-8")
        return str(self.active_goals.relative_to(self.root))

    def recall_for_prompt(self, query: str = "", *, max_bytes: int = 6144) -> str:
        """Assemble a compact MemoryMiddleware block (owner, voice, active goals, style rules, relevant facts) (T30.2)."""
        from tandem_brain.folders import config_file

        parts: list[str] = []
        used = 0

        def add_block(title: str, text: str, limit: int = 1400) -> None:
            nonlocal used
            clean = str(text or "").strip()
            if not clean:
                return
            clean = re.sub(r"(?i)(sk-[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]{12,}|password\s*[:=]\s*\S+)", "[REDACTED]", clean)
            if len(clean) > limit:
                clean = clean[:limit].rstrip() + "…"
            block = f"### {title}\n{clean}"
            size = len(block.encode("utf-8"))
            if used + size > max_bytes:
                return
            parts.append(block)
            used += size

        for label, path in (
            ("Owner Profile", config_file(self.root, "owner.md")),
            ("Voice & Tone", config_file(self.root, "voice.md")),
            ("Active Goals & Commitments", self.active_goals),
        ):
            if path.is_file():
                try:
                    add_block(label, path.read_text(encoding="utf-8"), limit=1200)
                except OSError:
                    pass

        # Style hints from edited Approval-Cards
        if self.style.is_dir():
            style_snippets = []
            for sp in sorted(self.style.glob("*.md"))[:4]:
                try:
                    tail = "\n".join(sp.read_text(encoding="utf-8").splitlines()[-8:]).strip()
                    if tail:
                        style_snippets.append(tail)
                except OSError:
                    continue
            if style_snippets:
                add_block("Learned Style Preferences", "\n\n".join(style_snippets), limit=1200)

        # Relevant topic/buffer recall for current user query + latest buffer lines
        seen_ids: set[str] = set()
        recalled: list[str] = []
        words = [w for w in re.findall(r"[A-Za-zÄÖÜäöüß0-9]{4,}", str(query or ""))][:5]
        for w in words:
            try:
                for hit in self.recall(w)[:4]:
                    hid = str(hit.get("id") or hit.get("text"))
                    if hid not in seen_ids:
                        seen_ids.add(hid)
                        recalled.append(f"- {hit['text']}")
            except CommandError:
                continue
        if self.buffer.is_file():
            try:
                for blk in _blocks(self.buffer.read_text(encoding="utf-8"))[-8:]:
                    if blk["id"] not in seen_ids:
                        seen_ids.add(blk["id"])
                        recalled.append(f"- {blk['text']}")
            except OSError:
                pass
        if recalled:
            add_block("Remembered Facts & Context", "\n".join(recalled[:14]), limit=1800)

        return "\n\n".join(parts)

    def import_legacy(self, memory_file: str | Path | None = None) -> int:
        """One-time import from senses' Data/memory.json (commitments and learned facts)."""
        marker = self.base / "senses-memory-imported.json"
        if marker.exists():
            return 0
        source = Path(memory_file) if memory_file else self.root / "Data" / "memory.json"
        try:
            payload = json.loads(source.read_text(encoding="utf-8")) if source.exists() else {"version": 1, "commitments": [], "facts": []}
        except (OSError, ValueError) as error:
            raise CommandError("bad_memory", f"Cannot import legacy memory: {error}") from None
        if not isinstance(payload, dict) or payload.get("version") != 1:
            raise CommandError("bad_memory", "Legacy memory must have version 1")
        imported = 0
        for kind in ("commitments", "facts"):
            values = payload.get(kind, [])
            if not isinstance(values, list):
                continue
            for value in values:
                if not isinstance(value, dict) or not str(value.get("text", "")).strip():
                    continue
                source_name = f"senses.{kind}:{value.get('id', 'legacy')}"
                self.note(str(value["text"]), source_name)
                imported += 1
        marker.write_text(json.dumps({"imported": imported, "source": str(source)}, indent=2) + "\n", encoding="utf-8")
        return imported

    def record_style_diff(self, target: str, draft: str, final: str) -> str | None:
        """Edit-Diff-Learning (M16 T16.5): store a concise style rule in Memory/style/<target>.md when a card is edited."""
        d_clean, f_clean = str(draft or "").strip(), str(final or "").strip()
        if not d_clean or not f_clean or d_clean == f_clean:
            return None
        slug = _slug(target or "general")
        path = self.style / f"{slug}.md"
        stamp = datetime.now().astimezone().strftime("%Y-%m-%d %H:%M")
        entry = (
            f"\n## Edit {stamp}\n"
            f"- Original draft: {d_clean[:240]}\n"
            f"- Approved version: {f_clean[:240]}\n"
        )
        if not path.exists():
            path.write_text(f"# Style notes: {target or slug}\n{entry}", encoding="utf-8")
        else:
            with path.open("a", encoding="utf-8") as fh:
                fh.write(entry)
        return str(path.relative_to(self.root))

    def style_hints(self, target: str) -> str:
        slug = _slug(target or "general")
        path = self.style / f"{slug}.md"
        if not path.is_file():
            return ""
        return path.read_text(encoding="utf-8").strip()

    def propose_conflict_diff(self, topic: str, old_fact: str, new_fact: str, source: str) -> dict[str, Any]:
        """Write a reviewable conflict diff to Memory/dreams/ for user Approve/Reject on the Memory page."""
        diff_id = "diff_" + uuid.uuid4().hex[:10]
        path = self.dreams / f"{diff_id}.json"
        record = {
            "id": diff_id,
            "status": "pending",
            "topic": _slug(topic),
            "old": str(old_fact).strip(),
            "new": str(new_fact).strip(),
            "source": str(source).strip() or "dream",
            "created": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
        path.write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return record

    def resolve_conflict_diff(self, diff_id: str, *, approve: bool) -> dict[str, Any]:
        clean = re.sub(r"[^a-z0-9_-]", "", str(diff_id).lower())
        path = self.dreams / f"{clean}.json"
        if not path.is_file():
            raise CommandError("not_found", f"Dream diff {diff_id} not found")
        record = json.loads(path.read_text(encoding="utf-8"))
        record["status"] = "approved" if approve else "rejected"
        path.write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        if approve:
            self.note(record["new"], f"dream-approved:{record['source']}")
        return record

    def _index(self, ident: str, path: Path, scope: str, text: str) -> None:
        if not self.store:
            return
        rel = str(path.relative_to(self.root))
        data = {"id": ident, "path": rel, "scope": scope, "text": text, "updated": datetime.now().astimezone().isoformat()}
        rows = self.store.read({"entity": "memory_index", "id": ident})
        self.store.apply({"entity": "memory_index", "op": "update" if rows else "insert", "id": ident, "data": data}, by="memory")

    def _delete_index(self, ident: str) -> None:
        if self.store and self.store.read({"entity": "memory_index", "id": ident}):
            self.store.apply({"entity": "memory_index", "op": "delete", "id": ident}, by="memory")


def create_tools(memory: Memory) -> tuple[Callable[..., Any], ...]:
    def note(text: str, source: str) -> dict[str, str]:
        return {"id": memory.note(text, source)}

    def recall(query: str, scope: str | None = None) -> dict[str, Any]:
        return {"results": memory.recall(query, scope)}

    for fn, schema in zip((note, recall), TOOL_SCHEMAS, strict=True):
        fn.__name__ = schema["name"]
        fn.__doc__ = schema["description"]
    return note, recall
