"""HTTP contract of the data endpoints: status mapping, query validation, no leaked internals."""

import asyncio
import gc
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)
os.chdir(_BACKEND_DIR)

import backend.app as app_module
from fastapi import HTTPException
from fastapi.testclient import TestClient

FootballAPIError = app_module.FootballAPIError
client = TestClient(app_module.app, raise_server_exceptions=False)


class FootballRouteTests(unittest.TestCase):
    ROUTES = {
        "/api/matches": "get_all_matches",
        "/api/match/1": "get_match",
        "/api/team/1": "get_team_details",
        "/api/team/1/matches": "get_team_matches",
        "/api/player/1": "get_player_details",
    }

    def test_success_passes_the_payload_through(self) -> None:
        for path, fn in self.ROUTES.items():
            with patch.object(app_module.football_api, fn, AsyncMock(return_value={"id": 1})):
                resp = client.get(path)
            self.assertEqual((resp.status_code, resp.json()), (200, {"id": 1}), path)

    def test_upstream_errors_keep_their_status(self) -> None:
        for status in (404, 429, 502, 503):
            for path, fn in self.ROUTES.items():
                err = FootballAPIError(status, "upstream says no")
                with patch.object(app_module.football_api, fn, AsyncMock(side_effect=err)):
                    resp = client.get(path)
                self.assertEqual(resp.status_code, status, path)
                self.assertEqual(resp.json()["detail"], "upstream says no")

    def test_unexpected_errors_hide_internals(self) -> None:
        for path, fn in self.ROUTES.items():
            boom = AsyncMock(side_effect=RuntimeError("db password=hunter2"))
            with patch.object(app_module.football_api, fn, boom), self.assertLogs() as logs:
                resp = client.get(path)
            self.assertIn("hunter2", "\n".join(logs.output))
            self.assertEqual(resp.status_code, 500, path)
            self.assertEqual(resp.json()["detail"], "Football data unavailable. Try again shortly.")

    def test_non_numeric_id_is_rejected(self) -> None:
        self.assertEqual(client.get("/api/match/abc").status_code, 422)

    def test_team_matches_limit_bounds(self) -> None:
        for limit in (0, 51):
            self.assertEqual(client.get(f"/api/team/1/matches?limit={limit}").status_code, 422)


class SearchRouteTests(unittest.TestCase):
    def test_query_length_bounds(self) -> None:
        self.assertEqual(client.get("/api/search?q=a").status_code, 422)
        self.assertEqual(client.get(f"/api/search?q={'a' * 51}").status_code, 422)

    def test_unavailable_index_is_503(self) -> None:
        err = app_module.football_api.SearchUnavailableError("No search sources could be loaded")
        with patch.object(app_module.football_api, "search", AsyncMock(side_effect=err)):
            self.assertEqual(client.get("/api/search?q=arsenal").status_code, 503)
        with patch.object(app_module.football_api, "search_ids", AsyncMock(side_effect=err)):
            self.assertEqual(client.get("/api/search/ids").status_code, 503)

    def test_results_pass_through(self) -> None:
        found = {"teams": [{"id": 57}], "players": []}
        with patch.object(app_module.football_api, "search", AsyncMock(return_value=found)):
            self.assertEqual(client.get("/api/search?q=arsenal").json(), found)


class NewsRouteTests(unittest.TestCase):
    ROUTES = {"/api/news": "get_news", "/api/transfers": "get_transfer_news"}

    def test_bad_input_is_400(self) -> None:
        for path, fn in self.ROUTES.items():
            err = AsyncMock(side_effect=ValueError("unknown source"))
            with patch.object(app_module.news, fn, err):
                resp = client.get(path)
            self.assertEqual((resp.status_code, resp.json()["detail"]), (400, "unknown source"))

    def test_feeds_being_down_is_a_503_without_an_alert(self) -> None:
        for path, fn in self.ROUTES.items():
            down = AsyncMock(side_effect=app_module.news.NewsUnavailableError("down"))
            with (
                patch.object(app_module.news, fn, down),
                self.assertNoLogs(app_module.logger, "ERROR"),
            ):
                self.assertEqual(client.get(path).status_code, 503, path)

    def test_unexpected_errors_hide_internals(self) -> None:
        for path, fn in self.ROUTES.items():
            boom = AsyncMock(side_effect=OSError("feed down"))
            with patch.object(app_module.news, fn, boom), self.assertLogs() as logs:
                resp = client.get(path)
            self.assertIn("feed down", "\n".join(logs.output))
            self.assertEqual(resp.status_code, 500, path)
            self.assertEqual(resp.json()["detail"], "News unavailable. Try again shortly.")

    def test_limit_bounds(self) -> None:
        for path in self.ROUTES:
            for limit in (0, 51):
                self.assertEqual(client.get(f"{path}?limit={limit}").status_code, 422)


class FplRouteTests(unittest.TestCase):
    ROUTES = {"/api/fpl/manager/7": "get_manager", "/api/fpl/manager/7/squad": "get_squad"}

    def test_unknown_manager_is_404(self) -> None:
        for path, fn in self.ROUTES.items():
            err = AsyncMock(side_effect=ValueError("FPL manager not found (id may be wrong)."))
            with patch.object(app_module.fpl_api, fn, err):
                self.assertEqual(client.get(path).status_code, 404, path)

    def test_fpl_outage_is_502_with_a_fixed_message(self) -> None:
        for path, fn in self.ROUTES.items():
            err = AsyncMock(
                side_effect=app_module.fpl_api.FPLUnavailableError("FPL API error 503.")
            )
            # An error log would raise a Sentry alert for something we can't fix.
            with patch.object(app_module.fpl_api, fn, err), self.assertNoLogs(level="ERROR"):
                resp = client.get(path)
            self.assertEqual(resp.status_code, 502, path)
            self.assertEqual(resp.json()["detail"], "FPL data unavailable. Try again shortly.")


class LiveEventsRouteTests(unittest.TestCase):
    def test_unknown_league_is_rejected_before_streaming(self) -> None:
        resp = client.get("/api/events?league=nope")
        self.assertEqual((resp.status_code, resp.json()["detail"]), (400, "Unknown league."))


class DigestRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._patch = patch.object(app_module, "_DIGEST_BRIEFS_DIR", Path(self._tmp.name))
        self._patch.start()

    def tearDown(self) -> None:
        self._patch.stop()
        self._tmp.cleanup()

    def test_no_briefs_is_404(self) -> None:
        self.assertEqual(client.get("/api/digests/latest").status_code, 404)

    def test_latest_dated_brief_wins_and_other_files_are_ignored(self) -> None:
        for name, text in [("2026-12-12.md", "old"), ("2026-12-13.md", "new"), ("notes.md", "x")]:
            (Path(self._tmp.name) / name).write_text(text)
        resp = client.get("/api/digests/latest")
        self.assertEqual(resp.json(), {"date": "2026-12-13", "brief_markdown": "new"})


class BracketSessionRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        from src.bracket import BracketService

        self._tmp = tempfile.TemporaryDirectory()
        self._orig = app_module.bracket_service
        app_module.bracket_service = BracketService(
            db_path=os.path.join(self._tmp.name, "bracket.db"),
            lock_at_iso="2099-01-01T00:00:00+00:00",
        )
        self.client = TestClient(app_module.app, raise_server_exceptions=False)

    def tearDown(self) -> None:
        app_module.bracket_service = self._orig
        self._tmp.cleanup()

    def test_entry_binds_a_session_that_logout_clears(self) -> None:
        created = self.client.post("/api/bracket/entry", json={"name": "Ana"})
        self.assertEqual(created.status_code, 200)
        self.assertEqual(self.client.get("/api/bracket/me").status_code, 200)

        self.assertEqual(self.client.delete("/api/bracket/session").status_code, 204)
        self.assertEqual(self.client.get("/api/bracket/me").status_code, 404)

    def test_incomplete_bracket_cannot_be_submitted(self) -> None:
        self.client.post("/api/bracket/entry", json={"name": "Ana"})
        self.assertEqual(self.client.post("/api/bracket/me/submit").status_code, 400)


class DashboardCacheTests(unittest.IsolatedAsyncioTestCase):
    PAYLOAD = {
        "league": "premier_league",
        "standings": [],
        "live_fixtures": [],
        "upcoming_fixtures": [],
    }

    def setUp(self) -> None:
        app_module._dashboard_cache.clear()
        app_module._dashboard_inflight.clear()

    def tearDown(self) -> None:
        app_module._dashboard_cache.clear()
        app_module._dashboard_inflight.clear()

    def _build(self, **kwargs) -> AsyncMock:
        return patch.object(app_module, "_build_dashboard_payload", AsyncMock(**kwargs))

    async def test_fresh_cache_skips_upstream(self) -> None:
        with self._build(return_value=self.PAYLOAD) as build:
            await app_module._get_dashboard_cached("premier_league")
            second = await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(build.await_count, 1)
        self.assertFalse(second["stale"])

    async def test_concurrent_callers_share_one_fetch(self) -> None:
        release = asyncio.Event()

        async def slow(_league: str) -> dict:
            await release.wait()
            return self.PAYLOAD

        with self._build(side_effect=slow) as build:
            waiters = [app_module._get_dashboard_cached("premier_league") for _ in range(3)]
            gathered = asyncio.gather(*waiters)
            await asyncio.sleep(0)
            release.set()
            results = await asyncio.wait_for(gathered, 5)
        self.assertEqual(build.await_count, 1)
        self.assertEqual(results, [{**self.PAYLOAD, "stale": False}] * 3)

    async def test_a_cancelled_caller_does_not_cancel_the_shared_fetch(self) -> None:
        release = asyncio.Event()

        async def slow(_league: str) -> dict:
            await release.wait()
            return self.PAYLOAD

        with self._build(side_effect=slow) as build:
            first = asyncio.create_task(app_module._get_dashboard_cached("premier_league"))
            await asyncio.sleep(0)
            second = asyncio.create_task(app_module._get_dashboard_cached("premier_league"))
            await asyncio.sleep(0)
            first.cancel()
            release.set()
            out = await asyncio.wait_for(second, 5)
        self.assertEqual(out, {**self.PAYLOAD, "stale": False})
        self.assertEqual(build.await_count, 1)

    async def test_a_build_finished_after_its_caller_left_is_still_cached(self) -> None:
        release = asyncio.Event()

        async def slow(_league: str) -> dict:
            await release.wait()
            return self.PAYLOAD

        with self._build(side_effect=slow) as build:
            caller = asyncio.create_task(app_module._get_dashboard_cached("premier_league"))
            await asyncio.sleep(0)
            refresh = app_module._dashboard_inflight["premier_league"]
            caller.cancel()
            release.set()
            await asyncio.wait_for(asyncio.wait([refresh]), 5)
            await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(build.await_count, 1)
        self.assertEqual(app_module._dashboard_inflight, {})

    async def test_failure_after_every_caller_left_logs_no_asyncio_error(self) -> None:
        release = asyncio.Event()

        async def fail(_league: str) -> dict:
            await release.wait()
            raise FootballAPIError(429, "rate limited")

        with self._build(side_effect=fail):
            caller = asyncio.create_task(app_module._get_dashboard_cached("premier_league"))
            await asyncio.sleep(0)
            refresh = app_module._dashboard_inflight["premier_league"]
            with self.assertNoLogs("asyncio", "ERROR"):
                caller.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await caller
                release.set()
                await asyncio.wait_for(asyncio.wait([refresh]), 5)
                del refresh
                gc.collect()

    async def test_upstream_failure_serves_the_expired_payload_as_stale(self) -> None:
        app_module._dashboard_cache["premier_league"] = (time.monotonic() - 1, self.PAYLOAD)
        for status in (429, 502, 503):
            with self.subTest(status), self._build(side_effect=FootballAPIError(status, "down")):
                out = await app_module._get_dashboard_cached("premier_league")
                self.assertEqual(out, {**self.PAYLOAD, "stale": True})

    async def test_stale_payload_stops_calling_old_matches_live_or_upcoming(self) -> None:
        payload = {
            **self.PAYLOAD,
            "live_fixtures": [{"id": 1}],
            "upcoming_fixtures": [
                {"id": 2, "status": "TIMED", "date": "2020-01-01T15:00:00Z"},
                {"id": 3, "status": "TIMED", "date": "2999-01-01T15:00:00Z"},
            ],
        }
        for age, live in ((60, [{"id": 1}]), (600, [])):
            app_module._dashboard_cache["premier_league"] = (time.monotonic() - age, payload)
            with (
                self.subTest(age),
                self._build(side_effect=FootballAPIError(502, "down")),
            ):
                out = await app_module._get_dashboard_cached("premier_league")
                self.assertEqual(out["live_fixtures"], live)
                self.assertEqual([f["id"] for f in out["upcoming_fixtures"]], [3])

    async def test_cooldown_serves_the_saved_payload_without_a_build(self) -> None:
        cache = app_module._dashboard_cache
        cache["premier_league"] = (time.monotonic() - 1, self.PAYLOAD)
        with (
            patch.object(app_module.football_api, "is_cooling_down", return_value=True),
            self._build(return_value=self.PAYLOAD) as build,
        ):
            saved = await app_module._get_dashboard_cached("premier_league")
            unsaved = await app_module._get_dashboard_cached("la_liga")
        self.assertEqual((saved["stale"], unsaved["stale"]), (True, False))
        self.assertEqual(build.await_count, 1)

    async def test_cooldown_still_builds_when_fresh_scores_are_at_hand(self) -> None:
        api = app_module.football_api
        app_module._dashboard_cache["premier_league"] = (time.monotonic() - 1, self.PAYLOAD)
        fresh = {**self.PAYLOAD, "live_fixtures": [{"id": 1}]}
        with (
            patch.object(api, "is_cooling_down", return_value=True),
            patch.object(api, "has_fresh_scores", AsyncMock(return_value=True)),
            self._build(return_value=fresh),
        ):
            out = await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(out["live_fixtures"], [{"id": 1}])

    async def test_news_being_down_does_not_take_the_league_page_with_it(self) -> None:
        api = app_module.football_api
        table = {"standings": [{"team_id": 57}]}
        down = AsyncMock(side_effect=app_module.news.NewsUnavailableError("down"))
        with (
            patch.object(api, "get_standings", AsyncMock(return_value=table)),
            patch.object(api, "get_dashboard_fixtures", AsyncMock(return_value={})),
            patch.object(api, "get_top_scorers", AsyncMock(return_value={"scorers": []})),
            patch.object(app_module.news, "get_news", down),
        ):
            out = await app_module._get_dashboard_cached("premier_league")
        self.assertEqual((out["standings"], out["news"]), (table["standings"], []))

    async def test_stale_scorers_mark_the_dashboard_stale(self) -> None:
        api = app_module.football_api
        scorers = {"scorers": [], "stale": True}
        with (
            patch.object(api, "get_standings", AsyncMock(return_value={})),
            patch.object(api, "get_dashboard_fixtures", AsyncMock(return_value={})),
            patch.object(api, "get_top_scorers", AsyncMock(return_value=scorers)),
            patch.object(app_module.news, "get_news", AsyncMock(return_value={})),
        ):
            for _ in range(2):  # built, then cached
                out = await app_module._get_dashboard_cached("premier_league")
                self.assertTrue(out["stale"])

    async def test_payload_past_the_stale_limit_is_not_served(self) -> None:
        too_old = time.monotonic() - app_module.football_api.MAX_STALE_SECONDS - 1
        app_module._dashboard_cache["premier_league"] = (too_old, self.PAYLOAD)
        with self._build(side_effect=FootballAPIError(429, "rate limited")):
            with self.assertRaises(HTTPException) as ctx:
                await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(ctx.exception.status_code, 429)

    async def test_rate_limit_without_a_cache_is_429(self) -> None:
        with self._build(side_effect=FootballAPIError(429, "rate limited")):
            with self.assertRaises(HTTPException) as ctx:
                await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(ctx.exception.status_code, 429)

    async def test_unknown_league_is_400_without_an_upstream_call(self) -> None:
        with self._build(return_value=self.PAYLOAD) as build:
            with self.assertRaises(HTTPException) as ctx:
                await app_module._get_dashboard_cached("nope")
        self.assertEqual((ctx.exception.status_code, build.await_count), (400, 0))
        self.assertEqual(app_module._dashboard_inflight, {})

    async def test_internal_value_error_is_a_500_not_bad_input(self) -> None:
        with self._build(side_effect=ValueError("could not parse 'x' in news feed")):
            with self.assertRaises(HTTPException) as ctx:
                await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(ctx.exception.status_code, 500)
        self.assertEqual(ctx.exception.detail, "Football data unavailable. Try again shortly.")

    async def test_failure_hides_internals_and_the_next_call_retries(self) -> None:
        with self._build(side_effect=RuntimeError("boom")):
            with self.assertRaises(HTTPException) as ctx:
                await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(ctx.exception.status_code, 500)
        self.assertEqual(ctx.exception.detail, "Football data unavailable. Try again shortly.")
        self.assertNotIn("premier_league", app_module._dashboard_inflight)

        with self._build(return_value=self.PAYLOAD) as build:
            await app_module._get_dashboard_cached("premier_league")
        self.assertEqual(build.await_count, 1)


if __name__ == "__main__":
    unittest.main()
