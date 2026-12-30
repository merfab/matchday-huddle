"""Wikipedia lookup, against a fake Wikipedia."""

import asyncio
import functools
import time

import httpx
import pytest

from src.tools import wiki

WIKITEXT = """{{Short description|Footballer}}
{{Infobox football biography
| name = Ana Silva
| birth_date = <!-- not }} the end --> {{birth date and age|1992|6|15}}
| current_club = [[Porto F.C.|Porto]]<ref>{{cite web|title=Ana = Porto}}</ref>
| years1 = 2017–2026 <!-- keep -->
| clubs1 = [[Benfica]]<ref name="x" />
| nickname =
| caps1 = 315 | goals1 = 191
| position =
{{ubl|Winger
|Forward}}
}}
'\'\'Ana Silva\'\'\' is a footballer.
{{Other box
| not = in the fact box
}}"""
PAGE = {
    "ns": 0,
    "index": 1,
    "title": "Ana Silva",
    "fullurl": "https://en.wikipedia.org/wiki/Ana_Silva",
    "extract": "Ana Silva is a footballer.",
    "revisions": [{"timestamp": "2026-12-25T05:06:32Z", "slots": {"main": {"content": WIKITEXT}}}],
}

OTHER = {**PAGE, "title": "Ana Silva (politician)", "index": 2}


@pytest.fixture
def serve(monkeypatch):
    """Answers every request with the given response, and records the requests."""
    client, requests = httpx.AsyncClient, []

    def start(response: httpx.Response) -> list[httpx.Request]:
        def handler(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            return response

        transport = httpx.MockTransport(handler)
        monkeypatch.setattr(
            wiki.httpx, "AsyncClient", functools.partial(client, transport=transport)
        )
        return requests

    return start


def _lookup(topic: str) -> dict:
    return asyncio.run(wiki.lookup_wikipedia(topic))


def test_returns_the_fact_box_introduction_and_source(serve):
    requests = serve(httpx.Response(200, json={"query": {"pages": [OTHER, PAGE]}}))
    out = _lookup("ana silva")
    assert out == {
        "topic": "Ana Silva",
        "found": True,
        "last_edited": "2026-12-25T05:06:32Z",
        "facts": (
            "name = Ana Silva\n"
            "birth_date = {{birth date and age|1992|6|15}}\n"
            "current_club = Porto\n"
            "years1 = 2017–2026\n"
            "clubs1 = Benfica\n"
            "caps1 = 315\n"
            "goals1 = 191\n"
            "position = {{ubl|Winger |Forward}}"
        ),
        "summary": "Ana Silva is a footballer.",
        "url": "https://en.wikipedia.org/wiki/Ana_Silva",
        "other_matches": ["Ana Silva (politician)"],
    }
    [request] = requests
    sent = request.url.params
    assert (sent["gsrsearch"], sent["rvslots"], sent["rvsection"]) == ("ana silva", "main", "0")


def test_a_page_without_a_fact_box_still_has_its_introduction(serve):
    page = {**PAGE, "revisions": [{**PAGE["revisions"][0], "slots": {"main": {"content": "Text"}}}]}
    serve(httpx.Response(200, json={"query": {"pages": [page]}}))
    out = _lookup("offside")
    assert (out["facts"], out["summary"]) == ("", "Ana Silva is a footballer.")


def test_only_articles_count(serve):
    serve(httpx.Response(200, json={"query": {"pages": [{**PAGE, "ns": 2}]}}))
    assert _lookup("User:Ana Silva") == {"topic": "User:Ana Silva", "found": False}


@pytest.mark.parametrize("unclosed", ["[[", "<ref", "<ref>", "<!--", "{{", "|", "\n"])
def test_a_page_of_unclosed_markup_is_read_quickly(unclosed):
    start = time.perf_counter()
    wiki._fact_box("{{Infobox person\n" + unclosed * 40_000)
    assert time.perf_counter() - start < 1


def test_no_matching_page(serve):
    serve(httpx.Response(200, json={"batchcomplete": True}))
    assert _lookup("Nope") == {"topic": "Nope", "found": False}


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(503),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json={"error": {"info": "too busy"}}),
    ],
)
def test_a_failure_is_an_error_not_a_missing_page(serve, response):
    serve(response)
    with pytest.raises(httpx.HTTPError):
        _lookup("Ana Silva")
