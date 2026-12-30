"""FastAPI endpoint tests using TestClient.

Tests focus on:
- 503 when bracket service is not ready (get_bracket_service dependency)
- 401 when admin token is missing or wrong
- BracketError → correct HTTP status via exception handler
- /health returns 200
- Bracket config/leaderboard return 200 when service is ready
"""

import os
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

# Ensure backend/ is on sys.path so app.py resolves its relative imports
# (e.g. `from src.graph import build_graph`). conftest.py does this for pytest
# but is ignored by `python -m unittest discover`.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)
os.chdir(_BACKEND_DIR)

from fastapi.testclient import TestClient


class HealthEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        # Import app fresh; patch bracket_service before creating client.
        import backend.app as app_module

        self.app_module = app_module
        self.client = TestClient(app_module.app, raise_server_exceptions=False)

    def test_health_returns_200(self) -> None:
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("status", data)
        self.assertIn("bracket_ready", data)

    def test_health_reports_the_deployed_commit(self) -> None:
        with patch.dict(os.environ, {"RENDER_GIT_COMMIT": "abc123"}):
            self.assertEqual(self.client.get("/health").json()["commit"], "abc123")
        with patch.dict(os.environ):
            os.environ.pop("RENDER_GIT_COMMIT", None)
            self.assertIsNone(self.client.get("/health").json()["commit"])


class BracketServiceDependencyTests(unittest.TestCase):
    """503 when bracket_service global is None."""

    def setUp(self) -> None:
        import backend.app as app_module

        self.app_module = app_module
        self._original = app_module.bracket_service
        app_module.bracket_service = None
        self.client = TestClient(app_module.app, raise_server_exceptions=False)

    def tearDown(self) -> None:
        self.app_module.bracket_service = self._original

    def test_config_503_when_service_not_ready(self) -> None:
        resp = self.client.get("/api/bracket/config")
        self.assertEqual(resp.status_code, 503)

    def test_leaderboard_503_when_service_not_ready(self) -> None:
        resp = self.client.get("/api/bracket/leaderboard")
        self.assertEqual(resp.status_code, 503)

    def test_me_get_503_when_service_not_ready(self) -> None:
        resp = self.client.get("/api/bracket/me")
        self.assertEqual(resp.status_code, 503)


class AdminTokenTests(unittest.TestCase):
    """401/503 behaviour on admin-protected endpoints."""

    def setUp(self) -> None:
        import backend.app as app_module

        self.app_module = app_module
        self._orig_service = app_module.bracket_service
        self._orig_token = app_module._ADMIN_TOKEN

        # Wire up a real service so the dependency chain gets past get_bracket_service.
        # Import from `src.bracket` (not `backend.src.bracket`) to match the class
        # object registered in app.py's exception handler.
        self._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(self._tmpdir.name, "bracket.db")
        from src.bracket import BracketService  # type: ignore[import]

        app_module.bracket_service = BracketService(
            db_path=db_path, lock_at_iso="2099-01-01T00:00:00+00:00"
        )
        app_module._ADMIN_TOKEN = "secret-token"
        self.client = TestClient(app_module.app, raise_server_exceptions=False)

    def tearDown(self) -> None:
        self.app_module.bracket_service = self._orig_service
        self.app_module._ADMIN_TOKEN = self._orig_token
        self._tmpdir.cleanup()

    def test_upsert_results_401_without_token(self) -> None:
        resp = self.client.put(
            "/api/bracket/results",
            json={"tournament_slug": "wc-2026", "results": {"r32_1": "2A"}, "source": "test"},
        )
        self.assertEqual(resp.status_code, 401)

    def test_upsert_results_401_with_wrong_token(self) -> None:
        resp = self.client.put(
            "/api/bracket/results",
            json={"tournament_slug": "wc-2026", "results": {"r32_1": "2A"}, "source": "test"},
            headers={"x-admin-token": "wrong"},
        )
        self.assertEqual(resp.status_code, 401)

    def test_upsert_results_200_with_correct_token(self) -> None:
        # Use the live home team of r32_1 so the result passes winner validation
        # regardless of which group seeds the resolved overlay has filled in.
        from backend.src.bracket import BRACKET_MATCHES

        winner = BRACKET_MATCHES["r32_1"]["home"]
        resp = self.client.put(
            "/api/bracket/results",
            json={"tournament_slug": "wc-2026", "results": {"r32_1": winner}, "source": "test"},
            headers={"x-admin-token": "secret-token"},
        )
        self.assertEqual(resp.status_code, 200)

    def test_backup_requires_the_admin_token(self) -> None:
        for headers in ({}, {"x-admin-token": "wrong"}):
            resp = self.client.get("/api/bracket/backup", headers=headers)
            self.assertEqual(resp.status_code, 401)
            self.assertNotIn(b"SQLite", resp.content)

    def test_backup_restores_into_a_working_service_without_the_api_cache(self) -> None:
        from src.bracket import BracketService  # type: ignore[import]

        service = self.app_module.bracket_service
        service.create_or_get_entry("Ana", "ana@example.com", "Denver", "wc-2026")
        with sqlite3.connect(service.db_path) as conn:
            conn.execute("CREATE TABLE api_cache (payload TEXT)")
            conn.execute("INSERT INTO api_cache VALUES ('cached')")

        resp = self.client.get("/api/bracket/backup", headers={"x-admin-token": "secret-token"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["cache-control"], "no-store")
        self.assertNotIn(b"cached", resp.content)

        restored = os.path.join(self._tmpdir.name, "restored.db")
        with open(restored, "wb") as f:
            f.write(resp.content)
        BracketService(db_path=restored)
        with sqlite3.connect(restored) as conn:
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchone(), ("ok",))
            rows = conn.execute("SELECT name, email FROM participants").fetchall()
        self.assertEqual(rows, [("Ana", "ana@example.com")])
        with sqlite3.connect(service.db_path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM api_cache").fetchone(), (1,))

    def test_admin_token_not_configured_returns_503(self) -> None:
        self.app_module._ADMIN_TOKEN = ""
        resp = self.client.put(
            "/api/bracket/results",
            json={"tournament_slug": "wc-2026", "results": {"r32_1": "2A"}, "source": "test"},
            headers={"x-admin-token": "anything"},
        )
        self.assertEqual(resp.status_code, 503)


class BracketErrorHandlerTests(unittest.TestCase):
    """BracketError raised inside a handler maps to the correct HTTP status."""

    def setUp(self) -> None:
        import backend.app as app_module

        self.app_module = app_module
        self._orig_service = app_module.bracket_service
        self._tmpdir = tempfile.TemporaryDirectory()
        db_path = os.path.join(self._tmpdir.name, "bracket.db")
        from src.bracket import BracketService  # type: ignore[import]

        app_module.bracket_service = BracketService(
            db_path=db_path, lock_at_iso="2099-01-01T00:00:00+00:00"
        )
        self.client = TestClient(app_module.app, raise_server_exceptions=False)

    def tearDown(self) -> None:
        self.app_module.bracket_service = self._orig_service
        self._tmpdir.cleanup()

    def test_get_me_by_bad_session_returns_404(self) -> None:
        self.client.cookies.set("mdh_bracket_session", "nonexistent-token")
        resp = self.client.get("/api/bracket/me")
        self.assertEqual(resp.status_code, 404)

    def test_save_picks_without_session_returns_404(self) -> None:
        # The picks endpoint is session-scoped: with no session cookie there is
        # no entry to write to, so the session lookup 404s.
        import backend.app as app_module

        fresh_client = TestClient(app_module.app, raise_server_exceptions=False)
        resp = fresh_client.put(
            "/api/bracket/me/picks",
            json={"picks": {"r32_1": "2A"}},
        )
        self.assertEqual(resp.status_code, 404)

    def test_config_returns_200_with_correct_structure(self) -> None:
        resp = self.client.get("/api/bracket/config")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("tournament_slug", data)
        self.assertIn("matches", data)
        self.assertIn("flow", data)
        self.assertIn("required_picks", data)

    def test_leaderboard_returns_200_with_correct_structure(self) -> None:
        resp = self.client.get("/api/bracket/leaderboard")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("leaderboard", data)
        self.assertIn("participants", data)


if __name__ == "__main__":
    unittest.main()


class DashboardPayloadTests(unittest.IsolatedAsyncioTestCase):
    async def test_champions_league_upcoming_comes_from_the_api(self) -> None:
        from unittest.mock import AsyncMock, patch

        import backend.app as app_module

        upcoming = [{"id": 1, "home_team": "Inter", "away_team": "Club Brugge"}]
        api = app_module.football_api
        with (
            patch.object(api, "get_standings", AsyncMock(return_value={})),
            patch.object(
                api,
                "get_dashboard_fixtures",
                AsyncMock(return_value={"upcoming_fixtures": upcoming}),
            ),
            patch.object(api, "get_top_scorers", AsyncMock(return_value={})),
            patch.object(app_module.news, "get_news", AsyncMock(return_value={})),
        ):
            payload = await app_module._build_dashboard_payload("champions_league")

        self.assertEqual(payload["upcoming_fixtures"], upcoming)

    async def test_results_list_is_as_long_as_upcoming(self) -> None:
        from unittest.mock import AsyncMock, patch

        import backend.app as app_module

        api = app_module.football_api
        fixtures = AsyncMock(return_value={})
        with (
            patch.object(api, "get_standings", AsyncMock(return_value={})),
            patch.object(api, "get_dashboard_fixtures", fixtures),
            patch.object(api, "get_top_scorers", AsyncMock(return_value={})),
            patch.object(app_module.news, "get_news", AsyncMock(return_value={})),
        ):
            await app_module._build_dashboard_payload("premier_league")

        limits = fixtures.call_args.kwargs
        self.assertEqual(limits["limit_recent"], limits["limit_upcoming"])
        self.assertGreaterEqual(limits["limit_recent"], 20)


class DashboardScorersTests(unittest.IsolatedAsyncioTestCase):
    async def test_rate_limited_scorers_do_not_fail_the_dashboard(self) -> None:
        from unittest.mock import AsyncMock, patch

        import backend.app as app_module

        api = app_module.football_api
        with (
            patch.object(api, "get_standings", AsyncMock(return_value={"standings": [1]})),
            patch.object(api, "get_dashboard_fixtures", AsyncMock(return_value={})),
            patch.object(
                api,
                "get_top_scorers",
                AsyncMock(side_effect=app_module.FootballAPIError(429, "rate limited")),
            ),
            patch.object(app_module.news, "get_news", AsyncMock(return_value={})),
        ):
            payload = await app_module._build_dashboard_payload("premier_league")

        self.assertEqual(payload["standings"], [1])
        self.assertEqual(payload["scorers"], [])

    async def test_a_saved_table_keeps_fresh_scores_and_is_labelled(self) -> None:
        from unittest.mock import AsyncMock, patch

        import backend.app as app_module

        api = app_module.football_api
        standings = AsyncMock(return_value={"standings": [1], "stale": True})
        fixtures = AsyncMock(return_value={"live_fixtures": [2]})
        with (
            patch.object(api, "get_standings", standings),
            patch.object(api, "get_dashboard_fixtures", fixtures),
            patch.object(api, "get_top_scorers", AsyncMock(return_value={})),
            patch.object(app_module.news, "get_news", AsyncMock(return_value={})),
        ):
            payload = await app_module._build_dashboard_payload("premier_league")

        self.assertTrue(standings.call_args.kwargs["is_stale_ok"])
        self.assertEqual((payload["live_fixtures"], payload["stale"]), ([2], True))
