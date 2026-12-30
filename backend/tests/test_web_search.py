"""Tests for the DuckDuckGo web search tool.

We patch the sync helper so the test stays offline and we don't depend on
DDGS itself behaving.
"""

from __future__ import annotations

import os
import sys
import unittest
from unittest.mock import patch

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from backend.src.tools import web_search  # noqa: E402


class SearchWebTests(unittest.IsolatedAsyncioTestCase):
    async def test_happy_path_maps_ddgs_rows(self) -> None:
        raw = [
            {
                "title": "Champions League final",
                "href": "https://uefa.com/final",
                "body": "Saturday.",
            },
            {"title": "Match preview", "href": "https://example.com/preview", "body": "Lineups."},
        ]
        with patch.object(web_search, "_sync_search", return_value=raw):
            out = await web_search.search_web("ucl final", limit=2)

        self.assertEqual(out["query"], "ucl final")
        self.assertEqual(len(out["results"]), 2)
        self.assertEqual(out["results"][0]["title"], "Champions League final")
        self.assertEqual(out["results"][0]["url"], "https://uefa.com/final")
        self.assertEqual(out["results"][0]["snippet"], "Saturday.")

    async def test_drops_rows_without_url(self) -> None:
        raw = [
            {"title": "Good", "href": "https://example.com/good", "body": ""},
            {"title": "Bad", "href": "", "body": "no url"},
            {"title": "Ad", "href": "/go/v1/ASjRxsKY", "body": "broken redirect"},
        ]
        with patch.object(web_search, "_sync_search", return_value=raw):
            out = await web_search.search_web("x")
        self.assertEqual(len(out["results"]), 1)
        self.assertEqual(out["results"][0]["title"], "Good")

    async def test_exception_returns_shaped_error(self) -> None:
        with patch.object(web_search, "_sync_search", side_effect=RuntimeError("network down")):
            out = await web_search.search_web("anything")
        self.assertEqual(out["query"], "anything")
        self.assertEqual(out["results"], [])
        self.assertIn("network down", out["error"])

    async def test_limit_clamped_to_range(self) -> None:
        captured: dict = {}

        def fake(_client, _query: str, limit: int):
            captured["limit"] = limit
            return []

        with patch.object(web_search, "_sync_search", side_effect=fake):
            await web_search.search_web("q", limit=999)
        self.assertEqual(captured["limit"], 10)

        with patch.object(web_search, "_sync_search", side_effect=fake):
            await web_search.search_web("q", limit=0)
        self.assertEqual(captured["limit"], 1)
