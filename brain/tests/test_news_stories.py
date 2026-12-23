"""Newspaper stories: photos, original text, selection rules, keywords and the summary written by the user's model."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import threading

import httpx
import pytest

from tandem_brain import news_stories
from tandem_brain.config import Config
from tandem_brain.errors import CommandError
from tandem_brain.main import _news_summarizer
from tandem_brain.news_stories import cut, download, keyword_in, parse_feed_xml, pick_stories
from tandem_brain.newsletter import NewsletterService, build_podcast_script, get_config, save_config
from tandem_brain.store import Store

NOW = datetime(2026, 12, 23, 8, 0, tzinfo=timezone.utc)
LONG = "Forschende haben eine Batterie gebaut, die auch bei großer Kälte zuverlässig Strom liefert und sehr lange hält."


@pytest.fixture
def store(tmp_path: Path):
    (tmp_path / "Data").mkdir()
    opened = Store(tmp_path / "Data" / "tandem.db")
    yield opened
    opened.close()


def story(headline: str, *, url: str = "", hours: int = 1, source: str = "A", image: str = "", release: bool = False, text: str = "Kurzer Text."):
    return {"headline": headline, "text": text, "url": url or f"https://news.example/{headline.replace(' ', '-')}", "sourceLabel": source,
            "imageUrl": image, "published": (NOW - timedelta(hours=hours)).isoformat(), "release": release}


def names(stories):
    return [s["headline"] for s in stories]


def serve(monkeypatch, handler):
    """Answer every download from `handler(request)`; no test opens a real website."""
    client = httpx.AsyncClient
    monkeypatch.setattr(news_stories.httpx, "AsyncClient", lambda **kw: client(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(news_stories.socket, "getaddrinfo", lambda host, _port: [(0, 0, 0, "", ("10.0.0.5" if "intern" in host else "93.184.216.34", 0))])


# --- feeds --------------------------------------------------------------------------------------------------------

def test_feed_skips_small_images_audio_and_keeps_long_text_newest_first():
    xml = f"""<rss xmlns:media="http://search.yahoo.com/mrss/"><channel>
      <item><title>Alt</title><link>https://a.example/1</link><pubDate>Mon, 21 Dec 2026 08:00:00 GMT</pubDate>
        <description>{'Wort ' * 200}</description><media:thumbnail url="https://a.example/s.jpg" width="60"/></item>
      <item><title>Neu</title><link>https://a.example/2</link><pubDate>Tue, 22 Dec 2026 08:00:00 GMT</pubDate><description>x</description>
        <enclosure url="https://a.example/ton.mp3" type="audio/mpeg"/>
        <media:group><media:content url="https://a.example/m.jpg" width="460"/><media:content url="https://a.example/l.jpg" width="1200"/></media:group></item>
    </channel></rss>"""
    new, old = parse_feed_xml(xml, source_label="A")
    assert (new["headline"], new["imageUrl"]) == ("Neu", "https://a.example/l.jpg")
    assert (old["headline"], old["imageUrl"]) == ("Alt", "")
    assert len(old["text"]) > 900


def test_atom_feed_uses_the_article_link_and_marks_releases():
    xml = """<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>v2.1.0</title><updated>2026-12-22T08:00:00Z</updated>
      <link rel="self" href="https://a.example/api"/><link rel="alternate" href="https://a.example/v2"/><content>Neu</content></entry></feed>"""
    item = parse_feed_xml(xml, source_label="Werkzeug")[0]
    assert item["headline"] == "Werkzeug: v2.1.0"
    assert item["url"] == "https://a.example/v2"
    assert item["release"] is True


# --- selection ----------------------------------------------------------------------------------------------------

def test_stories_alternate_between_sources_without_doubles_or_old_ones():
    a = [story("A1"), story("A2"), story("A3"), story("A4"), story("Zu alt", hours=24 * 9)]
    b = [story("B1", source="B"), story("a1", source="B", url="https://b.example/x"), story("B2", source="B")]
    seen: set[str] = set()
    assert names(pick_stories([a, b], seen=seen, now=NOW)) == ["A1", "B1", "A2", "B2"]
    assert names(pick_stories([a], seen=seen, now=NOW)) == ["A3", "A4"]


def test_old_stories_appear_only_when_the_section_would_be_empty():
    assert names(pick_stories([[story("Alt", hours=24 * 30)]], seen=set(), now=NOW)) == ["Alt"]


def test_release_never_leads_and_quizzes_are_skipped_unless_nothing_else_exists():
    picked = pick_stories([[story("Tool: v1.2", release=True), story("Das große Quiz"), story("Echte Meldung", hours=5)]], seen=set(), now=NOW)
    assert names(picked) == ["Echte Meldung", "Tool: v1.2"]
    assert names(pick_stories([[story("Mein Podcast 12")]], seen=set(), now=NOW)) == ["Mein Podcast 12"]


def test_feed_with_one_link_for_everything_keeps_its_stories():
    same = "https://a.example/changelog"
    assert len(pick_stories([[story("Eins", url=same), story("Zwei", url=same)]], seen=set(), now=NOW)) == 2


def test_keywords_move_matching_stories_up_and_mark_them_but_filter_nothing():
    a = [story("Eins"), story("Zwei"), story("Drei"), story("Vier"), story("Fünf"), story("Neue Batterien aus Salz", hours=20)]
    picked = pick_stories([a], keywords=["KI", "Batterie"], seen=set(), now=NOW)
    assert names(picked) == ["Neue Batterien aus Salz", "Eins", "Zwei", "Drei"]
    assert [s["keyword"] for s in picked] == ["Batterie", "", "", ""]


def test_short_keywords_match_whole_words_only():
    assert keyword_in("Die KI lernt", ["ki"]) == "ki"
    assert keyword_in("Kinder lernen Skifahren", ["KI"]) == ""
    assert keyword_in("C++ und .NET", ["C++"]) == "C++"


def test_text_is_cut_at_a_sentence_end():
    text = "Das ist der erste ganze Satz hier. Dr. Meier sagt „Es geht. Wirklich“ dazu. Und dann kommt noch sehr viel mehr Text."
    assert cut(text, 80) == "Das ist der erste ganze Satz hier. Dr. Meier sagt „Es geht. Wirklich“ dazu."
    assert cut("kurz", 80) == "kurz"


# --- downloads ----------------------------------------------------------------------------------------------------

def test_download_refuses_private_addresses_also_after_a_redirect(monkeypatch):
    asked = []

    def handler(request):
        asked.append(str(request.url))
        return httpx.Response(302, headers={"location": "http://intern.example/secret"})

    serve(monkeypatch, handler)

    async def run(url):
        async with news_stories.httpx.AsyncClient() as client:
            await download(client, url, max_bytes=1000)

    for url in ("http://intern.example/", "https://a.example/", "file:///etc/passwd"):
        with pytest.raises(news_stories.DownloadError):
            asyncio.run(run(url))
    assert asked == ["https://a.example/"]


def test_download_stops_at_the_size_limit(monkeypatch):
    serve(monkeypatch, lambda _r: httpx.Response(200, content=b"x" * 50_000))

    async def run():
        async with news_stories.httpx.AsyncClient() as client:
            return await download(client, "https://a.example/", max_bytes=1000)

    assert len(asyncio.run(run())[0]) == 1000


# --- whole edition ------------------------------------------------------------------------------------------------

ARTICLE = f"""<html><head><meta content="/gross.jpg" property="og:image"></head><body><nav><p>{LONG} Navigation.</p></nav>
<article><p>{LONG}</p><p>Von Erika Muster</p><p>Images for download on the MIT News office website are made available to everyone.</p><p>{LONG} Zweiter Absatz.</p></article></body></html>"""


def feed(*titles):
    items = "".join(f"<item><title>{t}</title><link>https://a.example/{i}</link><description>Text aus dem Feed.</description></item>" for i, t in enumerate(titles))
    return f"<rss><channel>{items}</channel></rss>"


def configure(store, **patch):
    save_config(store, {"sections": [{"id": "ai", "name": "KI"}], "sources": [{"id": "s", "section": "ai", "label": "A", "url": "https://a.example/feed"}], **patch})


def service(tmp_path, store, **kw):
    return NewsletterService(tmp_path, store, clock=lambda: NOW, **kw)


def test_edition_carries_photo_and_original_paragraphs(tmp_path, store, monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins", "Zwei") if r.url.path == "/feed" else ARTICLE))
    configure(store)
    page = asyncio.run(service(tmp_path, store).run_now())["pages"][0]
    assert page["lead"]["imageUrl"] == "https://a.example/gross.jpg"
    assert page["lead"]["paragraphs"] == [LONG, f"{LONG} Zweiter Absatz."]
    assert page["items"][0]["paragraphs"][0] == LONG
    assert "summary" not in page["lead"]


def test_broken_article_and_paywall_keep_the_feed_text(tmp_path, store, monkeypatch):
    def handler(request):
        if request.url.path == "/feed":
            return httpx.Response(200, text=feed("Eins", "Zwei"))
        if request.url.path == "/0":
            return httpx.Response(500)
        return httpx.Response(200, text=f"<article><p>{LONG}</p><p>Weiterlesen mit dem Digital-Abo, jederzeit kündigen und alles lesen.</p></article>")

    serve(monkeypatch, handler)
    configure(store)
    page = asyncio.run(service(tmp_path, store).run_now())["pages"][0]
    assert page["lead"]["paragraphs"] == ["Text aus dem Feed."]
    assert page["items"][0]["paragraphs"] == ["Text aus dem Feed."]
    assert page["lead"]["imageUrl"] == ""


def test_story_with_a_photo_leads_but_a_keyword_story_stays_first(tmp_path, store, monkeypatch):
    def handler(request):
        if request.url.path == "/feed":
            return httpx.Response(200, text=feed("Eins", "Zwei"))
        return httpx.Response(200, text=ARTICLE if request.url.path == "/1" else f"<article><p>{LONG}</p></article>")

    serve(monkeypatch, handler)
    configure(store)
    svc = service(tmp_path, store)
    assert asyncio.run(svc.run_now())["pages"][0]["lead"]["headline"] == "Zwei"
    save_config(store, {"keywords": ["Eins"]})
    lead = asyncio.run(svc.run_now())["pages"][0]["lead"]
    assert (lead["headline"], lead["keyword"]) == ("Eins", "Eins")


def test_private_photo_address_is_dropped(tmp_path, store, monkeypatch):
    page = ARTICLE.replace("/gross.jpg", "https://intern.example/router.jpg")
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins") if r.url.path == "/feed" else page))
    configure(store)
    assert asyncio.run(service(tmp_path, store).run_now())["pages"][0]["lead"]["imageUrl"] == ""


def test_evening_edition_uses_photos_and_text_too(tmp_path, store, monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins", "Zwei") if r.url.path == "/feed" else ARTICLE))
    configure(store)
    pages = asyncio.run(service(tmp_path, store).run_now({"editionType": "evening"}))["pages"]
    lead = next(p for p in pages if p["id"] == "ai")["lead"]
    assert lead["imageUrl"] and lead["paragraphs"][0] == LONG


# --- keywords and summary settings --------------------------------------------------------------------------------

def test_keyword_and_summary_settings_default_off_and_are_cleaned(store):
    assert (get_config(store)["keywords"], get_config(store)["summaries"]) == ([], False)
    cfg = save_config(store, {"keywords": [" Batterie ", "batterie", "", "NFL"], "summaries": True})
    assert (cfg["keywords"], cfg["summaries"]) == (["Batterie", "NFL"], True)
    assert save_config(store, {"time": "07:00"})["keywords"] == ["Batterie", "NFL"]


def test_summary_is_written_once_per_edition_and_read_aloud(tmp_path, store, monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins") if r.url.path == "/feed" else ARTICLE))
    prompts = []

    async def ask(prompt):
        prompts.append(prompt)
        return '```json\n{"ai": "Eine neue <b>Batterie</b> hält Kälte aus.", "fremd": "x"}\n```'

    configure(store)
    svc = service(tmp_path, store, summarize=ask)
    assert "summary" not in asyncio.run(svc.run_now())["pages"][0]["lead"]
    assert prompts == []
    save_config(store, {"summaries": True})
    edition = asyncio.run(svc.run_now())
    assert edition["pages"][0]["lead"]["summary"] == "Eine neue Batterie hält Kälte aus."
    assert len(prompts) == 1 and LONG in prompts[0]
    assert "Eine neue Batterie hält Kälte aus." in build_podcast_script(store)["script"]


@pytest.mark.parametrize("answer", ["kein JSON", '{"ai": 5}', "[]", RuntimeError("weg")])
def test_edition_appears_without_summary_when_the_model_fails(tmp_path, store, monkeypatch, answer):
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins") if r.url.path == "/feed" else ARTICLE))

    async def ask(_prompt):
        if isinstance(answer, Exception):
            raise answer
        return answer

    configure(store, summaries=True)
    edition = asyncio.run(service(tmp_path, store, summarize=ask).run_now())
    assert "summary" not in edition["pages"][0]["lead"]
    assert "Zusammenfassung" in edition["body"]


def test_evening_summary_never_sends_private_pages_to_the_model(tmp_path, store, monkeypatch):
    serve(monkeypatch, lambda r: httpx.Response(200, text=feed("Eins") if r.url.path == "/feed" else ARTICLE))
    store.apply({"entity": "project", "op": "insert", "data": {"id": "p1", "name": "Geheimprojekt", "mono": "GP", "kw": []}}, by="you")
    prompts = []

    async def ask(prompt):
        prompts.append(prompt)
        return "{}"

    configure(store, summaries=True)
    asyncio.run(service(tmp_path, store, summarize=ask).run_now({"editionType": "evening"}))
    assert len(prompts) == 1
    assert "Geheimprojekt" not in prompts[0]


def test_caption_marked_by_the_page_is_not_article_text():
    page = f'<article><p class="image-caption small">Ein Demonstrator vor der Montage im Labor.</p><p class="text">{LONG}</p></article>'
    assert news_stories._parse_article(page)[1] == [LONG]


def test_photo_of_a_story_that_was_never_read_is_not_passed_on_unchecked(monkeypatch):
    monkeypatch.setattr(news_stories, "ARTICLES_SECONDS", 0.05)

    async def stuck(*_args, **_kw):
        await asyncio.sleep(5)

    monkeypatch.setattr(news_stories, "download", stuck)
    stories = [story(f"S{n}", image="http://intern.example/x.jpg") for n in range(12)]
    asyncio.run(news_stories.read_articles(stories))
    assert {s["imageUrl"] for s in stories} == {""}


def test_summary_question_goes_to_the_chat_model_without_tools(tmp_path):
    asked = []

    class Gateway(BaseHTTPRequestHandler):
        def do_POST(self):
            asked.append((self.path, json.loads(self.rfile.read(int(self.headers["content-length"])))))
            body = json.dumps({"id": "1", "object": "chat.completion", "created": 1, "model": "m", "choices": [
                {"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": '{"ai": "Kurz."}'}}]}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Gateway)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    ask = _news_summarizer(Config(token="t", home=tmp_path, brain_port=0, senses_port=server.server_port))
    try:
        with pytest.raises(CommandError):
            asyncio.run(ask("Frage"))
        (tmp_path / "config").mkdir()
        (tmp_path / "config" / "models.toml").write_text('[roles]\nchat = "openai:test"\n', encoding="utf-8")
        assert asyncio.run(ask("Frage")) == '{"ai": "Kurz."}'
    finally:
        server.shutdown()
        server.server_close()
    [(path, question)] = asked
    assert (path, question["model"], question["messages"][0]["content"]) == ("/v1/chat/completions", "openai:test", "Frage")
    assert "tools" not in question
