"""Wikipedia lookup: a page's introduction plus its fact box, in one request."""

import re
from typing import Any

import httpx

_API_URL = "https://en.wikipedia.org/w/api.php"
_HEADERS = {"User-Agent": "MatchdayHuddle/1.0 (https://matchdayhuddle.com)"}
_MAX_CHARS = 4000  # Each for the introduction and the fact box; real ones rarely reach it.
_QUERY: dict[str, str | int] = {
    "action": "query",
    "format": "json",
    "formatversion": 2,
    "generator": "search",
    "gsrlimit": 4,
    "prop": "extracts|revisions|info",
    "exintro": 1,
    "explaintext": 1,
    "inprop": "url",
    "rvprop": "content|timestamp",
    "rvslots": "main",
    "rvsection": 0,
}


def _fact_box(wikitext: str) -> str:
    """The filled-in fields of the page's infobox, one `name = value` per line."""
    # Each pattern stops at the next opening mark, so a page full of unclosed ones stays fast.
    text = re.sub(
        r"<!--(?:(?!<!--).)*?-->|<ref[^<>]*/>|<ref(?:(?!<ref).)*?</ref>", "", wikitext, flags=re.S
    )
    text = re.sub(r"\[\[(?:[^\[\]|]*\|)?([^\[\]]*)\]\]", r"\1", text)
    start = re.search(r"\{\{\s*infobox", text, re.IGNORECASE)
    if not start:
        return ""
    fields, depth, field_start = [], 0, start.start()
    for mark in re.finditer(r"\{\{|\}\}|\|", text[start.start() :]):
        position = start.start() + mark.start()
        if depth == 1 and mark[0] != "{{":
            fields.append(text[field_start:position].partition("="))
            field_start = position + 1
        depth += {"{{": 1, "}}": -1, "|": 0}[mark[0]]
        if depth == 0:
            break
    return "\n".join(
        f"{name.strip()} = {' '.join(value.split())}" for name, _, value in fields if value.strip()
    )


async def lookup_wikipedia(topic: str) -> dict[str, Any]:
    """The best-matching English article. Raises httpx.HTTPError if Wikipedia can't answer."""
    async with httpx.AsyncClient(headers=_HEADERS, timeout=10) as client:
        response = await client.get(_API_URL, params={**_QUERY, "gsrsearch": topic})
    response.raise_for_status()
    try:
        data = response.json()
    except ValueError as exc:
        raise httpx.DecodingError("Wikipedia sent something other than JSON") from exc
    if "error" in data:  # Sent with status 200.
        raise httpx.HTTPError(f"Wikipedia: {data['error'].get('info')}")
    # A "User:" or "Talk:" search leaves the articles, and anyone can write anything there.
    pages = [p for p in data.get("query", {}).get("pages", []) if p["ns"] == 0]
    if not pages:
        return {"topic": topic, "found": False}
    page, *others = sorted(pages, key=lambda p: p["index"])
    revision = page["revisions"][0]
    return {
        "topic": page["title"],
        "found": True,
        "last_edited": revision["timestamp"],
        "facts": _fact_box(revision["slots"]["main"]["content"])[:_MAX_CHARS],
        "summary": page.get("extract", "")[:_MAX_CHARS],
        "url": page["fullurl"],
        "other_matches": [p["title"] for p in others],
    }
