"""Tests for the scorer-list and team-match shaping in football_api."""

from __future__ import annotations

import asyncio
import gc
import os
import sys
import time
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

import httpx

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from backend.src.tools import football_api  # noqa: E402


def _scorer(pid: int, team_id: int = 65) -> dict:
    return {
        "player": {"id": pid, "name": f"P{pid}"},
        "team": {"id": team_id, "name": f"T{team_id}"},
        "goals": 3,
        "assists": None,
        "playedMatches": 4,
    }


def _match(mid: int, status: str, date: str | None = None) -> dict:
    return {
        "id": mid,
        "utcDate": f"{date or f'2026-09-{mid:02d}'}T15:00:00Z",
        "status": status,
    }


_TABLE = {
    "season": {"startDate": "2026-08-21"},
    "standings": [{"type": "TOTAL", "table": [{"team": {"id": 57}}]}],
}


def _reset_search() -> None:
    football_api._search_expires.update(teams=0.0, players=0.0)
    for sources in football_api._search_sources.values():
        sources.clear()


class ScorerListTests(unittest.IsolatedAsyncioTestCase):
    async def test_top_scorers_share_one_full_list_request(self) -> None:
        api = AsyncMock(return_value={"scorers": [_scorer(i) for i in range(60)]})
        with patch.object(football_api, "_api_request", api):
            out = await football_api.get_top_scorers("premier_league", limit=999)
        self.assertEqual(len(out["scorers"]), 50)
        self.assertEqual(api.call_args.args[1], {"limit": 100})

    async def test_player_stats_skip_a_rate_limited_competition(self) -> None:
        async def fake(endpoint, params, ttl=None, is_stale_ok=False):
            if "/PL/" in endpoint:
                raise football_api.FootballAPIError(429, "rate limited")
            return {"competition": {"name": endpoint}, "scorers": [_scorer(7)]}

        with patch.object(football_api, "_api_request", side_effect=fake):
            stats, is_partial = await football_api.get_player_season_stats(7)
        self.assertTrue(is_partial)
        self.assertEqual(len(stats), len(football_api.SEASON_STATS_COMPETITIONS) - 1)
        self.assertTrue(all(s["player_id"] == 7 for s in stats))


class TeamMatchesTests(unittest.IsolatedAsyncioTestCase):
    async def test_latest_finished_and_next_scheduled(self) -> None:
        now = datetime.now(UTC)
        today = now.date()
        season = [_match(i, "FINISHED") for i in range(1, 13)] + [
            _match(13, "IN_PLAY"),
            _match(14, "POSTPONED"),
            _match(15, "SCHEDULED", today.isoformat()),
            _match(16, "SCHEDULED", (today + timedelta(days=3)).isoformat()),
            # Saved data still calls these upcoming after they kicked off.
            _match(17, "SCHEDULED", (today - timedelta(days=1)).isoformat()),
            {
                **_match(18, "TIMED"),
                "utcDate": (now - timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
        ]
        with patch.object(
            football_api, "_api_request", AsyncMock(return_value={"matches": season})
        ):
            out = await football_api.get_team_matches(57, limit=10)
        self.assertEqual([m["id"] for m in out["matches"]], list(range(3, 13)))
        self.assertEqual([m["id"] for m in out["upcoming"]], [15, 16])


def test_fold_makes_names_typeable_on_a_plain_keyboard():
    assert football_api.fold("Ødegaard Łukasz Đorđe Groß Kadıoğlu O’Reilly") == (
        "odegaard lukasz dorde gross kadioglu o'reilly"
    )


class SearchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        _reset_search()

    async def test_matches_ignoring_accents_and_reuses_the_index(self) -> None:
        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint.endswith("/standings"):
                return {
                    "competition": {"name": "PL"},
                    "standings": [
                        {"type": "TOTAL", "table": [{"team": {"id": 1, "name": "Arsenal FC"}}]}
                    ],
                }
            return {
                "competition": {"name": "PL"},
                "scorers": [_scorer(9) | {"player": {"id": 9, "name": "Kylian Mbappé"}}],
            }

        api = AsyncMock(side_effect=fake)
        with patch.object(football_api, "_api_request", api):
            first = await football_api.search("mbappe")
            calls = api.await_count
            second = await football_api.search("arsenal")
            ids = await football_api.search_ids()
            for sources in football_api._search_sources.values():
                rows = sources.pop("la_liga")
                with self.assertRaises(football_api.SearchUnavailableError):
                    await football_api.search_ids()
                sources["la_liga"] = rows
        self.assertEqual(ids, {"teams": [1], "players": [9]})
        self.assertEqual([p["name"] for p in first["players"]], ["Kylian Mbappé"])
        self.assertEqual([t["name"] for t in second["teams"]], ["Arsenal FC"])
        self.assertEqual(api.await_count, calls)

    async def test_short_names_match_and_failed_rebuild_keeps_old_rows(self) -> None:
        async def first(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint.endswith("/standings"):
                return {
                    "competition": {"name": "PL"},
                    "standings": [
                        {
                            "type": "TOTAL",
                            "table": [
                                {
                                    "team": {
                                        "id": 65,
                                        "name": "Manchester City FC",
                                        "shortName": "Man City",
                                    }
                                }
                            ],
                        }
                    ],
                }
            return {"competition": {"name": "PL"}, "scorers": []}

        with patch.object(football_api, "_api_request", AsyncMock(side_effect=first)):
            assert (await football_api.search("man city"))["teams"]
        football_api._search_expires.update(teams=0.0, players=0.0)
        failing = AsyncMock(side_effect=football_api.FootballAPIError(429, "rate limited"))
        with patch.object(football_api, "_api_request", failing):
            out = await football_api.search("man city")
        self.assertEqual([t["name"] for t in out["teams"]], ["Manchester City FC"])

    async def test_a_club_lookup_skips_players_and_admits_a_missing_league(self) -> None:
        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if "/PD/" in endpoint:
                raise football_api.FootballAPIError(429, "rate limited")
            table = [{"team": {"id": 57, "name": "Arsenal FC"}}]
            return {"standings": [{"type": "TOTAL", "table": table}]}

        api = AsyncMock(side_effect=fake)
        with patch.object(football_api, "_api_request", api):
            self.assertEqual([t["id"] for t in await football_api.search_teams("arsenal")], [57])
            with self.assertRaises(football_api.SearchUnavailableError):
                await football_api.search_teams("barcelona")
        self.assertEqual(api.await_count, 6)
        self.assertTrue(all(c.args[0].endswith("/standings") for c in api.await_args_list))

    async def test_a_name_with_no_latin_letters_matches_nothing(self) -> None:
        rows = [{"id": 57, "name": "Arsenal FC", "aliases": []}]
        with (
            patch.object(football_api, "_search_rows", AsyncMock(return_value=rows)),
            patch.object(football_api, "_is_search_complete", return_value=True),
        ):
            self.assertEqual(await football_api.search_teams("Реал Мадрид"), [])

    def test_clubs_are_found_by_the_words_people_type(self) -> None:
        rows = [
            {"id": 108, "name": "FC Internazionale Milano", "aliases": ["Inter", "INT"]},
            {"id": 98, "name": "AC Milan", "aliases": ["Milan", "MIL"]},
            {"id": 558, "name": "RC Celta de Vigo", "aliases": ["Celta", "CEL"]},
        ]
        for query, ids in {
            "milan": [98, 108],
            "inter milan": [108],
            "celta vigo": [558],
            "elta": [558],
            "celta madrid": [],
        }.items():
            with self.subTest(query):
                self.assertEqual([r["id"] for r in football_api._matches(rows, query, 8)], ids)

    async def test_a_club_is_found_by_the_english_name_the_site_shows(self) -> None:
        table = [{"team": {"id": 5, "name": "FC Bayern München", "shortName": "Bayern"}}]
        api = AsyncMock(return_value={"standings": [{"type": "TOTAL", "table": table}]})
        with patch.object(football_api, "_api_request", api):
            self.assertEqual(
                [t["id"] for t in await football_api.search_teams("bayern munich")], [5]
            )

    async def test_a_club_without_a_coach_still_has_a_profile(self) -> None:
        api = AsyncMock(return_value={"id": 57, "coach": None})
        with patch.object(football_api, "_api_request", api):
            self.assertIsNone((await football_api.get_team_info(57))["coach"])

    async def test_no_sources_at_all_is_an_error(self) -> None:
        failing = AsyncMock(side_effect=football_api.FootballAPIError(429, "rate limited"))
        with patch.object(football_api, "_api_request", failing):
            with self.assertRaises(football_api.SearchUnavailableError):
                await football_api.search("arsenal")


class CrestTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_badge_from_another_site_uses_the_providers_copy(self) -> None:
        own = "https://crests.football-data.org/57.svg"
        elsewhere = "https://upload.wikimedia.org/wikipedia/en/5/57/Le_Mans_FC_logo.svg"
        teams = [{"id": 57, "crest": own}, {"id": 535, "crest": elsewhere}, {"id": 9}]
        table = [{"team": t} for t in teams]
        api = AsyncMock(return_value={"standings": [{"type": "TOTAL", "table": table}]})
        with patch.object(football_api, "_api_request", api):
            rows = (await football_api.get_standings("ligue_1"))["standings"]
        self.assertEqual(
            [r["team_crest"] for r in rows],
            [own, "https://crests.football-data.org/535.png", None],
        )


def _league_phase(home: int, away: int, score: tuple | None, status: str = "FINISHED") -> dict:
    goals = dict(zip(("home", "away"), score or (None, None)))
    return {
        "id": home * 100 + away,
        "stage": "LEAGUE_STAGE",
        "status": status,
        "season": {"startDate": "2026-09-08"},
        "homeTeam": {"id": home, "name": f"T{home}"},
        "awayTeam": {"id": away, "name": f"T{away}"},
        "score": {"fullTime": goals},
    }


class EmptyTableTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        football_api._response_cache.clear()
        football_api._empty_tables.clear()
        self.addCleanup(football_api._response_cache.clear)
        self.addCleanup(football_api._empty_tables.clear)

    async def _standings(self, competition: str, matches: list[dict], **kwargs) -> dict:
        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint.endswith("/matches"):
                return {"matches": matches}
            return {"standings": [{"type": "TOTAL", "table": []}]}

        with patch.object(football_api, "_api_request", AsyncMock(side_effect=fake)):
            return await football_api.get_standings(competition, **kwargs)

    async def test_the_champions_league_table_is_worked_out_from_results(self) -> None:
        out = await self._standings(
            "champions_league",
            [
                _league_phase(1, 2, (3, 1)),
                _league_phase(3, 1, (0, 0)),
                _league_phase(2, 3, (1, 0), "IN_PLAY"),
                _league_phase(4, 2, None, "TIMED"),
                {**_league_phase(4, 1, (9, 0)), "stage": "PLAYOFFS"},
            ],
        )
        columns = ("position", "team_id", "played", "won", "drawn", "lost")
        goals = ("goals_for", "goals_against", "goal_difference", "points")
        self.assertEqual(
            [tuple(row[k] for k in columns + goals) for row in out["standings"]],
            [
                (1, 1, 2, 1, 1, 0, 3, 1, 2, 4),
                (2, 3, 1, 0, 1, 0, 0, 0, 0, 1),
                (3, 4, 0, 0, 0, 0, 0, 0, 0, 0),
                (4, 2, 1, 0, 0, 1, 1, 3, -2, 0),
            ],
        )

    async def test_level_clubs_are_split_by_away_goals(self) -> None:
        out = await self._standings(
            "champions_league", [_league_phase(1, 9, (2, 1)), _league_phase(8, 2, (1, 2))]
        )
        self.assertEqual([r["team_id"] for r in out["standings"]], [2, 1, 9, 8])

    async def test_other_empty_tables_stay_empty(self) -> None:
        matches = [_league_phase(1, 2, (3, 1))]
        self.assertEqual((await self._standings("serie_a", matches))["standings"], [])
        past = await self._standings("champions_league", matches, season=2024)
        self.assertEqual(past["standings"], [])
        current = await self._standings("champions_league", matches, season=2026)
        self.assertEqual(len(current["standings"]), 2)

    async def test_the_last_good_table_stands_in_for_a_day_with_one_alert(self) -> None:
        empty = {"standings": [{"type": "TOTAL", "table": []}]}
        api = AsyncMock(side_effect=[_TABLE, empty, empty, empty, _TABLE, empty])
        with (
            patch.object(football_api, "_api_request", api),
            self.assertLogs(football_api.logger, "ERROR") as logs,
        ):
            tables = [await football_api.get_standings("serie_a") for _ in range(3)]
            self.assertEqual([len(t["standings"]) for t in tables], [1, 1, 1])
            self.assertEqual([t["stale"] for t in tables], [False, True, True])
            self.assertEqual(len(logs.records), 1)

            with patch.object(football_api, "MAX_STALE_SECONDS", 0):
                self.assertEqual((await football_api.get_standings("serie_a"))["standings"], [])

            for _ in range(2):
                await football_api.get_standings("serie_a")
            self.assertEqual(len(logs.records), 2)

    async def test_an_old_copy_does_not_count_as_a_new_good_table(self) -> None:
        stale = {"stale": True, **_TABLE}
        with patch.object(football_api, "_api_request", AsyncMock(return_value=stale)):
            await football_api.get_standings("serie_a")
        self.assertEqual(football_api._response_cache, {})

    async def test_an_empty_table_is_asked_for_again_soon(self) -> None:
        api = AsyncMock(return_value={"standings": []})
        with (
            patch.object(football_api, "_api_request", api),
            patch.object(football_api, "_table_ttl", return_value=21600),
        ):
            await football_api.get_standings("serie_a")
            ttl = api.call_args.kwargs["ttl"]
            self.assertEqual(ttl({"standings": [{"table": []}]}), football_api._TTL_STANDINGS)
            self.assertEqual(ttl(_TABLE), 21600)

    async def test_search_keeps_its_clubs_when_a_table_is_empty(self) -> None:
        _reset_search()
        self.addCleanup(_reset_search)
        club = {"id": 57, "name": "Arsenal FC", "aliases": []}
        football_api._search_sources["teams"]["premier_league"] = [club]
        with patch.object(football_api, "_api_request", AsyncMock(return_value={"standings": []})):
            self.assertEqual([t["id"] for t in await football_api.search_teams("arsenal")], [57])
            self.assertEqual(await football_api.search_teams("zzz"), [])

    async def test_a_saved_table_only_answers_for_its_own_season(self) -> None:
        empty = {"standings": []}
        past = {**_TABLE, "season": {"startDate": "2024-08-16"}}
        api = AsyncMock(side_effect=[_TABLE, past, empty, empty])
        with patch.object(football_api, "_api_request", api):
            await football_api.get_standings("serie_a")
            await football_api.get_standings("serie_a", 2024)
            current = await football_api.get_standings("serie_a", 2026)
            self.assertEqual((current["season"], current["stale"]), ("2026", True))
            self.assertEqual((await football_api.get_standings("serie_a", 2024))["standings"], [])

    async def test_a_saved_table_in_use_is_not_evicted(self) -> None:
        api = AsyncMock(side_effect=[_TABLE, {"standings": []}, {"standings": []}])
        with (
            patch.object(football_api, "_api_request", api),
            patch.object(football_api, "_CACHE_MAX_ENTRIES", 2),
        ):
            await football_api.get_standings("serie_a")
            await football_api._set_cached_response("/teams/1", {})
            await football_api.get_standings("serie_a")
            await football_api._set_cached_response("/teams/2", {})
            self.assertEqual(len((await football_api.get_standings("serie_a"))["standings"]), 1)

    async def test_a_result_counts_as_soon_as_the_scores_show_it(self) -> None:
        kickoff = (datetime.now(UTC) - timedelta(hours=2)).isoformat()
        playing = {**_league_phase(1, 2, (2, 0), "IN_PLAY"), "utcDate": kickoff}

        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint == "/matches":
                return {"matches": [{**playing, "status": "FINISHED"}]}
            if endpoint.endswith("/matches"):
                return {"matches": [playing]}
            return {"standings": []}

        with patch.object(football_api, "_api_request", AsyncMock(side_effect=fake)):
            out = await football_api.get_standings("champions_league")
        self.assertEqual([r["points"] for r in out["standings"]], [3, 0])


class MatchScoreTests(unittest.TestCase):
    def test_shootout_kicks_are_not_goals(self) -> None:
        score = {
            "duration": "PENALTY_SHOOTOUT",
            "fullTime": {"home": 4, "away": 5},
            "regularTime": {"home": 1, "away": 1},
            "extraTime": {"home": 0, "away": 0},
            "penalties": {"home": 3, "away": 4},
        }
        self.assertEqual(football_api._match_score(score), {"home": 1, "away": 1})

    def test_shootout_without_regular_time_subtracts_penalties(self) -> None:
        score = {
            "duration": "PENALTY_SHOOTOUT",
            "fullTime": {"home": 4, "away": 5},
            "penalties": {"home": 3, "away": 4},
        }
        self.assertEqual(football_api._match_score(score), {"home": 1, "away": 1})

    def test_regular_and_extra_time_use_full_time(self) -> None:
        score = {"duration": "EXTRA_TIME", "fullTime": {"home": 1, "away": 0}}
        self.assertEqual(football_api._match_score(score), {"home": 1, "away": 0})


class GetMatchTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        football_api._match_contexts.clear()

    async def test_form_before_kickoff_h2h_excludes_match_and_context_is_cached(self) -> None:
        def team_match(mid: int, day: int) -> dict:
            return {
                "id": mid,
                "utcDate": f"2026-09-{day:02d}T15:00:00Z",
                "status": "FINISHED",
                "homeTeam": {"id": 1},
                "awayTeam": {"id": 2},
                "score": {"fullTime": {"home": 1, "away": 0}},
                "competition": {"name": "PL"},
            }

        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint == "/matches/9":
                return {
                    "id": 9,
                    "status": "FINISHED",
                    "utcDate": "2026-09-20T15:00:00Z",
                    "competition": {"name": "Premier League", "code": "PL"},
                    "homeTeam": {"id": 1, "name": "A"},
                    "awayTeam": {"id": 2, "name": "B"},
                    "score": {"fullTime": {"home": 1, "away": 1}},
                }
            if endpoint.endswith("/head2head"):
                return {"matches": [team_match(9, 20), team_match(5, 1)]}
            if endpoint.endswith("/standings"):
                return {
                    "standings": [
                        {
                            "type": "TOTAL",
                            "table": [{"team": {"id": 1}, "position": 3, "points": 10}],
                        }
                    ]
                }
            return {"matches": [team_match(i, i) for i in range(10, 25)]}

        api = AsyncMock(side_effect=fake)
        with patch.object(football_api, "_api_request", api):
            out = await football_api.get_match(9)
            calls = api.await_count
            await football_api.get_match(9)
        self.assertEqual([m["id"] for m in out["head_to_head"]], [5])
        self.assertEqual([m["id"] for m in out["home_team"]["recent"]], [15, 16, 17, 18, 19])
        self.assertEqual(out["home_team"]["position"], 3)
        self.assertEqual(api.await_count, calls + 1)

    async def test_context_failures_still_return_the_match(self) -> None:
        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            if endpoint == "/matches/9":
                return {
                    "id": 9,
                    "status": "TIMED",
                    "competition": {"name": "Premier League", "code": "PL"},
                    "homeTeam": {"id": 1, "name": "A"},
                    "awayTeam": {"id": 2, "name": "B"},
                    "score": {"fullTime": {"home": None, "away": None}},
                    "referees": [{"name": "Ref", "type": "REFEREE"}],
                }
            raise football_api.FootballAPIError(429, "rate limited")

        with patch.object(football_api, "_api_request", side_effect=fake):
            out = await football_api.get_match(9)
        self.assertEqual(out["referee"], "Ref")
        self.assertEqual(out["head_to_head"], [])
        self.assertEqual(out["home_team"]["recent"], [])
        self.assertIsNone(out["home_team"]["position"])


class ApiRequestTests(unittest.IsolatedAsyncioTestCase):
    """The single gateway to Football-Data: status mapping, caching, shared in-flight calls."""

    def serve(self, handler) -> list[str]:
        hits: list[str] = []

        async def counted(request: httpx.Request) -> httpx.Response:
            hits.append(request.url.path)
            return await handler(request)

        football_api._client = httpx.AsyncClient(
            base_url="https://fd.test", transport=httpx.MockTransport(counted)
        )
        return hits

    def setUp(self) -> None:
        football_api._response_cache.clear()
        football_api._inflight.clear()
        football_api._cooldown_until = 0.0

    async def asyncTearDown(self) -> None:
        await football_api.close_client()
        football_api._response_cache.clear()

    async def test_upstream_statuses_map_to_our_errors(self) -> None:
        # A 400 can mean an invalid API key, so it must never read as "not found".
        for upstream, ours in [
            (400, 502),
            (429, 429),
            (401, 503),
            (403, 503),
            (404, 404),
            (500, 502),
        ]:

            async def reply(_request, status=upstream):
                return httpx.Response(status)

            self.serve(reply)
            with self.assertRaises(football_api.FootballAPIError) as ctx:
                await football_api._api_request(f"/teams/{upstream}")
            self.assertEqual(ctx.exception.status_code, ours, upstream)
            await football_api._client.aclose()

    async def test_success_is_cached(self) -> None:
        async def reply(_request):
            return httpx.Response(200, json={"id": 57})

        hits = self.serve(reply)
        first = await football_api._api_request("/teams/57")
        second = await football_api._api_request("/teams/57")
        self.assertEqual((first, second, len(hits)), ({"id": 57}, {"id": 57}, 1))

    async def test_concurrent_callers_share_one_upstream_call(self) -> None:
        release = asyncio.Event()

        async def reply(_request):
            await release.wait()
            return httpx.Response(200, json={"id": 57})

        hits = self.serve(reply)
        calls = asyncio.gather(*(football_api._api_request("/teams/57") for _ in range(3)))
        await asyncio.sleep(0.01)
        release.set()
        self.assertEqual(await asyncio.wait_for(calls, 5), [{"id": 57}] * 3)
        self.assertEqual(len(hits), 1)

    async def test_failure_reaches_every_waiter_and_the_next_call_retries(self) -> None:
        release = asyncio.Event()

        async def fail(_request):
            await release.wait()
            return httpx.Response(429)

        hits = self.serve(fail)
        calls = asyncio.gather(
            *(football_api._api_request("/teams/57") for _ in range(3)), return_exceptions=True
        )
        await asyncio.sleep(0.01)
        release.set()
        results = await asyncio.wait_for(calls, 5)
        self.assertTrue(all(isinstance(r, football_api.FootballAPIError) for r in results))
        self.assertEqual(len(hits), 1)
        self.assertEqual(football_api._inflight, {})

        await football_api._client.aclose()

        async def ok(_request):
            return httpx.Response(200, json={"id": 57})

        self.serve(ok)
        self.assertEqual(await football_api._api_request("/teams/57"), {"id": 57})

    async def test_cancelled_fetcher_does_not_strand_the_waiters(self) -> None:
        release = asyncio.Event()

        async def reply(_request):
            await release.wait()
            return httpx.Response(200, json={"id": 57})

        hits = self.serve(reply)
        fetcher = asyncio.create_task(football_api._api_request("/teams/57"))
        await asyncio.sleep(0.01)
        waiters = asyncio.gather(*(football_api._api_request("/teams/57") for _ in range(2)))
        await asyncio.sleep(0.01)
        fetcher.cancel()
        release.set()
        self.assertEqual(await asyncio.wait_for(waiters, 5), [{"id": 57}] * 2)
        self.assertEqual(len(hits), 1)
        with self.assertRaises(asyncio.CancelledError):
            await fetcher

    def _expire(self, key: str, seconds_ago: float = 1) -> None:
        _, payload = football_api._response_cache[key]
        football_api._response_cache[key] = (time.monotonic() - seconds_ago, payload)

    async def test_expired_response_stands_in_for_a_failed_request(self) -> None:
        def unreachable(request):
            raise httpx.ConnectError("down", request=request)

        failures = {
            "429": lambda _r: httpx.Response(429),
            "500": lambda _r: httpx.Response(500),
            "401": lambda _r: httpx.Response(401),
            "network": unreachable,
        }
        for name, failure in failures.items():
            with self.subTest(name):
                answers = [lambda _r: httpx.Response(200, json={"id": 57}), failure]

                async def reply(request, answers=answers):
                    return answers.pop(0)(request)

                hits = self.serve(reply)
                self.setUp()
                await football_api._api_request("/teams/57", is_stale_ok=True)
                self._expire("/teams/57")
                with self.assertLogs(football_api.logger, "WARNING"):
                    out = await football_api._api_request("/teams/57", is_stale_ok=True)
                self.assertEqual((out, len(hits)), ({"id": 57, "stale": True}, 2))
                await football_api._client.aclose()

    async def test_network_failure_is_a_502(self) -> None:
        async def unreachable(request):
            raise httpx.ConnectTimeout("slow", request=request)

        self.serve(unreachable)
        with self.assertRaises(football_api.FootballAPIError) as ctx:
            await football_api._api_request("/teams/57")
        self.assertEqual(ctx.exception.status_code, 502)

    async def test_cooldown_spares_the_provider_but_not_live_or_unsaved_requests(self) -> None:
        async def limited(_request):
            return httpx.Response(429)

        hits = self.serve(limited)
        for key in ("/teams/1", "/teams/2"):
            football_api._response_cache[key] = (time.monotonic() - 1, {})
        for key in ("/teams/1", "/teams/1", "/teams/2"):
            await football_api._api_request(key, is_stale_ok=True)
        self.assertEqual(hits, ["/teams/1"])
        for key, is_stale_ok in (("/teams/2", False), ("/teams/3", True)):
            with self.assertRaises(football_api.FootballAPIError):
                await football_api._api_request(key, is_stale_ok=is_stale_ok)
        self.assertEqual(hits, ["/teams/1", "/teams/2", "/teams/3"])

    async def test_only_outages_and_rate_limits_start_a_cooldown(self) -> None:
        async def reply(request):
            return httpx.Response(int(request.url.path.rsplit("/", 1)[1]))

        self.serve(reply)
        for status, expected in {400: False, 403: False, 404: False, 429: True, 500: True}.items():
            with self.subTest(status):
                football_api._cooldown_until = 0.0
                with self.assertRaises(football_api.FootballAPIError):
                    await football_api._api_request(f"/x/{status}")
                self.assertEqual(football_api.is_cooling_down(), expected)

    async def test_stale_sources_are_retried_soon_and_reach_player_stats(self) -> None:
        async def saved(endpoint, params=None, ttl=None, is_stale_ok=False):
            return {
                "stale": is_stale_ok,
                "competition": {"name": "PL"},
                "scorers": [_scorer(7)],
            }

        now = time.monotonic()
        football_api._search_expires.update(teams=0.0, players=0.0)
        football_api._match_contexts.clear()
        with patch.object(football_api, "_api_request", side_effect=saved):
            await football_api.search("arsenal")
            await football_api._match_context(9, 1, 2, "PL", None)
            stats, is_partial = await football_api.get_player_season_stats(7)
        self.assertFalse(is_partial)
        for expires in football_api._search_expires.values():
            self.assertLess(expires, now + football_api._SEARCH_RETRY_TTL + 5)
        self.assertLess(
            football_api._match_contexts[9][0], now + football_api._CONTEXT_RETRY_TTL + 5
        )
        self.assertTrue(all(s["stale"] for s in stats) and stats)
        _reset_search()
        football_api._match_contexts.clear()

    async def test_stale_fallback_recovers_once_the_provider_does(self) -> None:
        answers = [
            httpx.Response(200, json={"v": 1}),
            httpx.Response(429),
            httpx.Response(200, json={"v": 2}),
        ]

        async def reply(_request):
            return answers.pop(0)

        self.serve(reply)
        seen = []
        for _ in range(3):
            football_api._cooldown_until = 0.0
            seen.append((await football_api._api_request("/teams/57", is_stale_ok=True))["v"])
            self._expire("/teams/57")
        self.assertEqual(seen, [1, 1, 2])

    async def test_no_stale_fallback_when_gone_too_old_or_not_opted_in(self) -> None:
        cases = [
            ("removed upstream", 404, 1, True),
            ("too old", 429, football_api.MAX_STALE_SECONDS + 1, True),
            ("live data", 429, 1, False),
        ]
        for name, status, age, is_stale_ok in cases:
            with self.subTest(name):

                async def reply(_request, status=status):
                    return httpx.Response(status)

                self.serve(reply)
                football_api._response_cache["/teams/57"] = (time.monotonic() - age, {"id": 57})
                with self.assertRaises(football_api.FootballAPIError) as ctx:
                    await football_api._api_request("/teams/57", is_stale_ok=is_stale_ok)
                self.assertEqual(ctx.exception.status_code, status)
                await football_api._client.aclose()

    async def test_live_match_failure_is_an_error_but_club_and_player_fall_back(self) -> None:
        async def limited(_request):
            return httpx.Response(429)

        self.serve(limited)
        past = time.monotonic() - 1
        for key in ("/matches/9", "/teams/57", "/teams/57/matches", "/persons/7"):
            football_api._response_cache[key] = (past, {"id": key})
        with self.assertRaises(football_api.FootballAPIError):
            await football_api.get_match(9)
        for lookup in (football_api.get_team_details(57), football_api.get_team_info(57)):
            team = await lookup
            self.assertEqual((team["id"], team["stale"]), ("/teams/57", True))
        self.assertEqual(
            await football_api.get_team_matches(57), {"stale": True, "matches": [], "upcoming": []}
        )
        player = await football_api.get_player_details(7)
        self.assertEqual((player["id"], player["stale"]), ("/persons/7", True))

    async def test_live_scores_come_from_the_request_all_leagues_share(self) -> None:
        def day(offset: int) -> str:
            return (datetime.now(UTC) + timedelta(days=offset)).strftime("%Y-%m-%d")

        season = [
            _match(1, "FINISHED", day(-9)),
            _match(2, "TIMED", day(-1)),
            _match(8, "TIMED", day(-1)),  # since moved to a date the shared request doesn't reach
            _match(3, "TIMED", day(1)),
            _match(4, "SCHEDULED", day(150)),
        ]
        recent = [_match(2, "IN_PLAY", day(-1)), _match(9, "IN_PLAY", day(-1))]
        refused: set[str] = set()

        async def reply(request):
            path = request.url.path
            if path in refused:
                return httpx.Response(429)
            matches = recent if path == "/matches" else season
            return httpx.Response(200, json={"matches": matches})

        async def ids(status: str, league: str = "premier_league", **kwargs):
            out = await football_api.get_fixtures(league, status=status, **kwargs)
            return [f["id"] for f in out["fixtures"]], out["stale"]

        hits = self.serve(reply)
        self.assertEqual(await ids("SCHEDULED"), ([3, 4], False))
        self.assertEqual(await ids("SCHEDULED", limit=1), ([3], False))
        self.assertEqual(hits, ["/competitions/PL/matches"], "upcoming needs no live scores")

        self.assertFalse(await football_api.has_fresh_scores())
        self.assertEqual(await ids("LIVE"), ([2], False))
        self.assertTrue(await football_api.has_fresh_scores())
        self.assertEqual(await ids("FINISHED"), ([1], False))
        self.assertEqual(await ids("TIMED"), ([3], False))
        self.assertEqual(await ids("LIVE", "la_liga"), ([2], False))
        self.assertEqual(hits, ["/competitions/PL/matches", "/matches", "/competitions/PD/matches"])

        with self.subTest("a saved season with fresh scores is up to date"):
            refused.add("/competitions/PL/matches")
            self._expire("/competitions/PL/matches")
            self.assertEqual(await ids("LIVE"), ([2], False))
            self.assertEqual(await ids("SCHEDULED"), ([3, 4], True))

        refused.add("/matches")
        [shared] = [k for k in football_api._response_cache if k.startswith("/matches?")]
        self._expire(shared)
        for status in ("FINISHED", "LIVE"):
            with self.subTest(status), self.assertRaises(football_api.FootballAPIError):
                await ids(status)

    async def test_a_season_just_fetched_survives_a_refused_shared_request(self) -> None:
        on = _match(1, "IN_PLAY", (datetime.now(UTC) - timedelta(days=1)).strftime("%Y-%m-%d"))

        async def reply(request):
            return httpx.Response(429 if request.url.path == "/matches" else 200, json=feed)

        feed = {"matches": [on]}
        self.serve(reply)
        out = await football_api.get_fixtures("premier_league", status="LIVE")
        self.assertEqual([f["id"] for f in out["fixtures"]], [1])

        minute_old = football_api._TTL_LIVE - football_api._TTL_QUIET_MATCHES
        self._expire("/competitions/PL/matches", minute_old)
        with self.assertRaises(football_api.FootballAPIError):
            await football_api.get_fixtures("premier_league", status="LIVE")

    async def test_a_saved_season_is_checked_even_with_no_match_on(self) -> None:
        async def reply(request):
            return httpx.Response(200 if request.url.path == "/matches" else 429, json=answer)

        answer = {"matches": [_match(1, "FINISHED")]}
        hits = self.serve(reply)
        football_api._response_cache["/competitions/PL/matches"] = (time.monotonic() - 1, answer)
        out = await football_api.get_fixtures("premier_league", status="FINISHED")
        self.assertFalse(out["stale"])
        self.assertIn("/matches", hits)

    async def test_a_cup_outside_the_shared_request_keeps_its_own_live_scores(self) -> None:
        async def reply(_request):
            return httpx.Response(200, json={"matches": [_match(1, "IN_PLAY")]})

        hits = self.serve(reply)
        await football_api.get_fixtures("world_cup", status="LIVE")
        self.assertEqual(hits, ["/competitions/WC/matches"])
        expires, _ = football_api._response_cache["/competitions/WC/matches"]
        self.assertAlmostEqual(expires - time.monotonic(), 45, delta=5)

    async def test_all_leagues_come_in_one_request_within_the_providers_window(self) -> None:
        def on(mid: int, code: str) -> dict:
            return {**_match(mid, "TIMED", "2099-01-01"), "competition": {"code": code}}

        queries = []

        async def reply(request):
            queries.append(dict(request.url.params))
            return httpx.Response(200, json={"matches": [on(1, "PL"), on(2, "CL")]})

        self.serve(reply)
        out = await football_api.get_all_matches()
        await football_api.get_all_matches()

        self.assertEqual(
            [(m["id"], m["league"]) for m in out["matches"]],
            [(1, "premier_league"), (2, "champions_league")],
        )
        self.assertFalse(out["stale"])
        [query] = queries
        self.assertEqual(query["competitions"], "PL,PD,BL1,SA,FL1,CL")
        today = datetime.now(UTC).date()
        self.assertEqual(query["dateFrom"], str(today - timedelta(days=2)))
        self.assertEqual(query["dateTo"], str(today + timedelta(days=8)))

    async def test_saved_matches_all_stay_but_lose_old_live_scores(self) -> None:
        def on(mid: int, status: str, home: int | None) -> dict:
            score = {"fullTime": {"home": home, "away": home}}
            return {**_match(mid, status), "competition": {"code": "PL"}, "score": score}

        feed = [on(1, "FINISHED", 2), on(2, "IN_PLAY", 1), on(3, "TIMED", None)]
        answers = [httpx.Response(200, json={"matches": feed})]

        async def reply(_request):
            return answers.pop() if answers else httpx.Response(429)

        self.serve(reply)
        await football_api.get_all_matches()
        [key] = football_api._response_cache
        finished, upcoming = (1, "FINISHED", 2), (3, "TIMED", None)
        for name, age, live in (
            ("just expired", 1, (2, "IN_PLAY", 1)),
            ("too old", football_api.MAX_STALE_LIVE_SECONDS + 1, (2, "TIMED", None)),
        ):
            with self.subTest(name):
                football_api._response_cache[key] = (time.monotonic() - age, {"matches": feed})
                out = await football_api.get_all_matches()
                self.assertEqual(
                    [(m["id"], m["status"], m["home_score"]) for m in out["matches"]],
                    [finished, live, upcoming],
                )
                self.assertTrue(out["stale"])

        football_api._response_cache.clear()
        with self.assertRaises(football_api.FootballAPIError):
            await football_api.get_all_matches()

    async def test_data_is_kept_until_a_match_can_change_it(self) -> None:
        def kickoff(hours: float) -> str:
            return (datetime.now(UTC) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")

        busy, quiet = (45, 300, 600), (1800, 21600, 21600)
        cases = {
            "nothing on": ([("FINISHED", -30), ("TIMED", 48)], quiet),
            "next kickoff in 2 hours": ([("TIMED", 2)], (1800, 7200, 7200)),
            "next kickoff in 11 minutes": ([("TIMED", 11 / 60)], (660, 660, 660)),
            "next kickoff in 10 seconds": ([("TIMED", 10 / 3600)], busy),
            "in play": ([("IN_PLAY", -1), ("TIMED", 48)], busy),
            "still settling": ([("FINISHED", -3.9)], busy),
            "settled": ([("FINISHED", -4.1)], quiet),
            "no result long after kickoff": ([("TIMED", -9)], busy),
            "suspended": ([("SUSPENDED", -9)], busy),
        }
        for name, (matches, expected) in cases.items():
            with self.subTest(name):
                feed = {
                    "matches": [
                        {
                            "id": i,
                            "status": status,
                            "utcDate": kickoff(hours),
                            "competition": {"code": "PL"},
                        }
                        for i, (status, hours) in enumerate(matches)
                    ]
                }

                async def reply(_request, feed=feed):
                    return httpx.Response(200, json={**feed, **_TABLE})

                self.serve(reply)
                self.setUp()
                await football_api.get_dashboard_fixtures("premier_league")
                self.assertEqual(await self._table_ttls(), expected[1:])
                expires, _ = football_api._response_cache["/competitions/PL/matches"]
                self.assertAlmostEqual(expires - time.monotonic(), 1800, delta=5)
                await football_api.get_all_matches()
                [expires] = [
                    v[0]
                    for k, v in football_api._response_cache.items()
                    if k.startswith("/matches?")
                ]
                self.assertAlmostEqual(expires - time.monotonic(), expected[0], delta=5)
                await football_api._client.aclose()

    async def _table_ttls(self) -> tuple[int, ...]:
        """Seconds the table and scorer list are kept, to the nearest 10."""
        await football_api.get_standings("premier_league")
        await football_api.get_top_scorers("premier_league")
        keys = ("standings", "scorers?limit=100")
        expiries = [football_api._response_cache[f"/competitions/PL/{k}"][0] for k in keys]
        return tuple(round(e - time.monotonic(), -1) for e in expiries)

    async def test_tables_are_kept_briefly_without_a_recent_fixture_list(self) -> None:
        async def reply(_request):
            return httpx.Response(200, json={"matches": [], **_TABLE})

        for name, age in {"never loaded": None, "too old": football_api.MAX_STALE_SECONDS}.items():
            with self.subTest(name):
                self.serve(reply)
                self.setUp()
                if age:
                    await football_api.get_dashboard_fixtures("premier_league")
                    self._expire("/competitions/PL/matches", age)
                self.assertEqual(await self._table_ttls(), (300, 600))
                await football_api._client.aclose()

    async def test_fixtures_can_be_narrowed_to_a_matchday(self) -> None:
        async def reply(_request):
            matches = [{**_match(i, "FINISHED"), "matchday": i} for i in (1, 2)]
            return httpx.Response(200, json={"matches": matches})

        self.serve(reply)
        out = await football_api.get_fixtures("premier_league", matchday=2)
        self.assertEqual([f["id"] for f in out["fixtures"]], [2])

    async def test_full_cache_evicts_the_oldest_fetch_not_the_shortest_lived(self) -> None:
        with patch.object(football_api, "_CACHE_MAX_ENTRIES", 2):
            await football_api._set_cached_response("/teams/1", {}, ttl=9999)
            await football_api._set_cached_response("/teams/2", {}, ttl=9999)
            await football_api._set_cached_response("/teams/1", {}, ttl=9999)
            await football_api._set_cached_response("/matches/9", {}, ttl=20)
        self.assertEqual(list(football_api._response_cache), ["/teams/1", "/matches/9"])

    async def test_non_json_body_is_an_upstream_error(self) -> None:
        async def reply(_request):
            return httpx.Response(200, text="<html>maintenance</html>")

        self.serve(reply)
        with self.assertRaises(football_api.FootballAPIError) as ctx:
            await football_api._api_request("/teams/57")
        self.assertEqual(ctx.exception.status_code, 502)

    async def test_failure_after_every_caller_left_logs_no_asyncio_error(self) -> None:
        release = asyncio.Event()

        async def fail(_request):
            await release.wait()
            return httpx.Response(429)

        self.serve(fail)
        caller = asyncio.create_task(football_api._api_request("/teams/57"))
        await asyncio.sleep(0.01)
        fetch = football_api._inflight["/teams/57"]
        with self.assertNoLogs("asyncio", "ERROR"):
            caller.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await caller
            release.set()
            await asyncio.wait_for(asyncio.wait([fetch]), 5)
            del fetch
            gc.collect()


class ApiKeyTests(unittest.TestCase):
    def test_missing_api_key_is_a_server_error_not_bad_input(self) -> None:
        with patch.dict(os.environ, {"FOOTBALL_DATA_API_KEY": ""}):
            with self.assertRaises(RuntimeError):
                football_api._get_api_key()


def _h2h(mid: int, home: int, away: int, score: dict, status: str = "FINISHED") -> dict:
    return {
        **_match(mid, status),
        "homeTeam": {"id": home, "name": f"T{home}"},
        "awayTeam": {"id": away, "name": f"T{away}"},
        "score": score,
    }


def _goals(home: int | None, away: int | None) -> dict:
    return {"fullTime": {"home": home, "away": away}}


class HeadToHeadTests(unittest.IsolatedAsyncioTestCase):
    async def h2h(self, season: list[dict], history: list[dict], limit: int = 10) -> dict:
        async def fake(endpoint, params=None, ttl=None, is_stale_ok=False):
            self.requested.append(endpoint)
            is_season = endpoint == "/teams/1/matches"
            return {"matches": season if is_season else history, "stale": not is_season}

        self.requested: list[str] = []
        with patch.object(football_api, "_api_request", fake):
            return await football_api.get_head_to_head(1, 2, limit=limit)

    async def test_combines_this_season_with_earlier_ones(self) -> None:
        latest = _h2h(9, 1, 2, _goals(2, 0))
        out = await self.h2h(
            season=[
                _h2h(8, 1, 3, _goals(5, 0)),
                latest,
                _h2h(20, 2, 1, _goals(None, None), "TIMED"),
            ],
            history=[
                _h2h(3, 2, 1, _goals(0, 1)),
                _h2h(9, 1, 2, _goals(None, None), "TIMED"),
                _h2h(2, 1, 2, _goals(1, 1)),
                _h2h(4, 2, 1, _goals(3, 1)),
                _h2h(5, 2, 1, _goals(None, None)),
            ],
            limit=2,
        )
        self.assertEqual(self.requested, ["/teams/1/matches", "/matches/9/head2head"])
        self.assertEqual(
            out["summary"], {"played": 4, "team1_wins": 2, "team2_wins": 1, "draws": 1}
        )
        self.assertEqual([m["id"] for m in out["matches"]], [9, 4])
        self.assertEqual((out["since"], out["stale"]), ("2026-09-02T15:00:00Z", True))

    async def test_shootout_is_a_draw_on_goals_in_play(self) -> None:
        shootout = {
            "duration": "PENALTY_SHOOTOUT",
            "fullTime": {"home": 4, "away": 5},
            "regularTime": {"home": 1, "away": 1},
            "penalties": {"home": 3, "away": 4},
        }
        out = await self.h2h([_h2h(9, 1, 2, shootout)], [])
        self.assertEqual(
            out["summary"], {"played": 1, "team1_wins": 0, "team2_wins": 0, "draws": 1}
        )
        self.assertEqual(out["matches"][0]["score"]["fullTime"], {"home": 1, "away": 1})

    async def test_no_meeting_on_record_yet(self) -> None:
        out = await self.h2h([_h2h(20, 1, 2, _goals(None, None), "TIMED")], [])
        self.assertEqual((out["summary"]["played"], out["since"], out["matches"]), (0, None, []))

    async def test_clubs_that_do_not_meet_this_season_are_not_a_zero_record(self) -> None:
        with self.assertRaisesRegex(ValueError, "past meetings aren't available"):
            await self.h2h([_h2h(8, 1, 3, _goals(5, 0))], [])


if __name__ == "__main__":
    unittest.main()
