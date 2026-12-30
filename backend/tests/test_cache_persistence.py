"""Tests that the API cache survives a restart: dump/load helpers and the SQLite round trip."""

import os
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import patch


class DumpLoadRoundtripTests(unittest.TestCase):
    """dump_cache / load_cache operate on the module-level _response_cache dict."""

    def setUp(self) -> None:
        from backend.src.tools import football_api

        self.football_api = football_api
        # Clear cache state before each test.
        football_api._response_cache.clear()

    def tearDown(self) -> None:
        self.football_api._response_cache.clear()

    def test_roundtrip_preserves_entries(self) -> None:
        now = time.monotonic()
        payload = {"standings": [{"team": "Arsenal", "points": 70}]}
        self.football_api._response_cache["/competitions/PL/standings"] = (now + 60, payload)

        dumped = self.football_api.dump_cache()
        self.football_api._response_cache.clear()
        self.football_api.load_cache(dumped)

        restored = self.football_api._response_cache.get("/competitions/PL/standings")
        self.assertIsNotNone(restored)
        _, restored_payload = restored
        self.assertEqual(restored_payload, payload)

    def test_only_entries_past_the_stale_limit_are_excluded_from_dump(self) -> None:
        now = time.monotonic()
        too_old = now - self.football_api.MAX_STALE_SECONDS - 1
        self.football_api._response_cache["fresh"] = (now + 60, {"ok": True})
        self.football_api._response_cache["fallback"] = (now - 1, {"old": True})
        self.football_api._response_cache["too old"] = (too_old, {"old": True})

        dumped = self.football_api.dump_cache()
        keys = [entry[0] for entry in dumped]
        self.assertEqual(keys, ["fresh", "fallback"])

    def test_empty_cache_dumps_empty_list(self) -> None:
        dumped = self.football_api.dump_cache()
        self.assertEqual(dumped, [])

    def test_load_empty_list_is_noop(self) -> None:
        self.football_api.load_cache([])
        self.assertEqual(len(self.football_api._response_cache), 0)

    def test_multiple_entries_roundtrip(self) -> None:
        now = time.monotonic()
        entries = {
            "/competitions/PL/standings": {"standings": []},
            "/competitions/CL/matches": {"matches": []},
            "/competitions/SA/scorers": {"scorers": []},
        }
        for key, payload in entries.items():
            self.football_api._response_cache[key] = (now + 120, payload)

        dumped = self.football_api.dump_cache()
        self.assertEqual(len(dumped), 3)
        self.football_api._response_cache.clear()
        self.football_api.load_cache(dumped)
        self.assertEqual(len(self.football_api._response_cache), 3)


class PersistRestoreTests(unittest.IsolatedAsyncioTestCase):
    """The app's own shutdown/startup functions, against a temporary SQLite file."""

    def setUp(self) -> None:
        import backend.app as app_module

        # The same module object app.py uses, which can differ from backend.src.tools.
        self.app = app_module
        self.football_api = app_module.football_api
        self._tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmpdir.cleanup)
        env = patch.dict(
            os.environ, {"BRACKET_DB_PATH": os.path.join(self._tmpdir.name, "bracket.db")}
        )
        env.start()
        self.addCleanup(env.stop)
        self._clear()
        self.addCleanup(self._clear)
        app_module._init_cache_table()

    def _clear(self) -> None:
        self.football_api._response_cache.clear()
        self.app._dashboard_cache.clear()

    async def _restart(self) -> None:
        await self.app._persist_caches()
        self._clear()
        await self.app._restore_caches()

    async def test_init_is_idempotent(self) -> None:
        self.app._init_cache_table()

    async def test_fresh_and_expired_entries_survive_a_restart(self) -> None:
        now = time.monotonic()
        self.football_api._response_cache.update(
            {"/teams/1": (now + 60, {"id": 1}), "/teams/2": (now - 60, {"id": 2})}
        )
        self.app._dashboard_cache["la_liga"] = (now - 60, {"league": "la_liga"})
        await self._restart()

        cache = self.football_api._response_cache
        self.assertEqual(
            {k: v for k, (_, v) in cache.items()}, {"/teams/1": {"id": 1}, "/teams/2": {"id": 2}}
        )
        self.assertAlmostEqual(cache["/teams/1"][0], now + 60, delta=5)
        self.assertAlmostEqual(cache["/teams/2"][0], now - 60, delta=5)
        self.assertEqual(self.app._dashboard_cache["la_liga"][1], {"league": "la_liga"})
        # Still expired, so the next request refreshes it instead of trusting it.
        self.assertIsNone(await self.football_api._get_cached_response("/teams/2"))

    async def test_entries_past_the_stale_limit_are_dropped(self) -> None:
        too_old = time.monotonic() - self.football_api.MAX_STALE_SECONDS - 60
        self.football_api._response_cache["/teams/1"] = (too_old, {})
        self.app._dashboard_cache["la_liga"] = (too_old, {})
        await self._restart()
        self.assertEqual(self.football_api._response_cache, {})
        self.assertEqual(self.app._dashboard_cache, {})

    async def test_rows_that_aged_out_while_the_app_was_down_are_not_restored(self) -> None:
        wall = time.time() - self.football_api.MAX_STALE_SECONDS - 60
        with sqlite3.connect(self.app._cache_db_path()) as conn:
            conn.execute("INSERT INTO api_cache VALUES (?, ?, ?)", ("/teams/1", "{}", wall))
        await self.app._restore_caches()
        self.assertEqual(self.football_api._response_cache, {})


if __name__ == "__main__":
    unittest.main()
