"""Web Search Tool.

Uses DuckDuckGo (no API key, no quota) for general-purpose lookups when the
specialised football tools don't cover the question — injuries, press conferences,
women's football, MLS, anything outside the Football-Data.org catalogue.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from ddgs import DDGS

logger = logging.getLogger(__name__)

_DEFAULT_REGION = "wt-wt"  # global
_DEFAULT_SAFESEARCH = "moderate"
_DEFAULT_TIMEOUT_SECONDS = 10.0

# Lazy-instantiated singleton so we reuse DDGS's internal HTTP session across
# tool calls instead of paying connection setup on every invocation.
_client: DDGS | None = None
_client_lock = asyncio.Lock()


async def _get_client() -> DDGS:
    global _client
    if _client is not None:
        return _client
    async with _client_lock:
        if _client is None:
            _client = DDGS()
    return _client


def _sync_search(client: DDGS, query: str, limit: int) -> list[dict[str, Any]]:
    return list(
        client.text(
            query,
            region=_DEFAULT_REGION,
            safesearch=_DEFAULT_SAFESEARCH,
            max_results=limit,
        )
    )


async def search_web(query: str, limit: int = 5) -> dict[str, Any]:
    """Run a DuckDuckGo text search and return the top results.

    Returns a dict with `results: [{title, url, snippet}, ...]` so the agent
    can both read and cite sources. On timeout or error, returns an empty
    result set with an `error` field so the model can recover.
    """
    client = await _get_client()
    try:
        raw = await asyncio.wait_for(
            asyncio.to_thread(_sync_search, client, query, max(1, min(limit, 10))),
            timeout=_DEFAULT_TIMEOUT_SECONDS,
        )
    except TimeoutError:
        logger.warning("Web search timed out for %r", query)
        return {"query": query, "results": [], "error": "Request timed out"}
    except Exception as exc:
        logger.warning("Web search failed for %r: %s", query, exc)
        return {"query": query, "results": [], "error": str(exc)}

    results = [
        {
            "title": item.get("title", "").strip(),
            "url": item.get("href", "").strip(),
            "snippet": item.get("body", "").strip(),
        }
        for item in raw
        if item.get("href", "").startswith("http")  # Ads come back as broken relative links.
    ]
    return {"query": query, "results": results}
