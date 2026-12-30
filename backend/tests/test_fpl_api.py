"""FPL client: response shaping and error mapping, against a fake FPL server."""

import os
import sys
import unittest

import httpx

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from src.tools import fpl_api

BOOTSTRAP = {
    "events": [{"id": 15, "average_entry_score": 52, "highest_score": 121}],
    "teams": [{"id": 1, "short_name": "ARS", "code": 3}],
    "element_types": [{"id": 3, "singular_name_short": "MID"}],
    "elements": [
        {
            "id": 10,
            "web_name": "Saka",
            "team": 1,
            "element_type": 3,
            "event_points": 9,
            "total_points": 98,
            "selected_by_percent": "41.2",
            "status": "d",
            "news": "Knock - 75% chance of playing",
        }
    ],
}
ENTRY = {
    "id": 7,
    "player_first_name": "Ana",
    "player_last_name": "Silva",
    "name": "Silva's XI",
    "summary_overall_rank": 12000,
    "summary_overall_points": 900,
    "summary_event_points": 64,
    "summary_event_rank": 300000,
    "current_event": 15,
}
HISTORY = {
    "current": [
        {
            "event": 15,
            "points": 64,
            "total_points": 900,
            "rank": 300000,
            "overall_rank": 12000,
            "event_transfers": 1,
            "event_transfers_cost": 4,
        }
    ]
}
PICKS = {
    "active_chip": "bboost",
    "picks": [
        {
            "element": 10,
            "position": 1,
            "is_captain": True,
            "is_vice_captain": False,
            "multiplier": 2,
        },
        {
            "element": 99,
            "position": 12,
            "is_captain": False,
            "is_vice_captain": False,
            "multiplier": 1,
        },
    ],
}


class FplTestCase(unittest.IsolatedAsyncioTestCase):
    def serve(self, routes: dict[str, object]) -> list[str]:
        """Point the client at a fake FPL; a route maps to JSON, a status code or an exception."""
        hits: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path.removeprefix("/api")
            hits.append(path)
            answer = routes.get(path, 404)
            if isinstance(answer, Exception):
                raise answer
            if isinstance(answer, int):
                return httpx.Response(answer)
            return httpx.Response(200, json=answer)

        fpl_api._client = httpx.AsyncClient(
            base_url=fpl_api.FPL_BASE, transport=httpx.MockTransport(handler)
        )
        return hits

    def setUp(self) -> None:
        fpl_api._cache.clear()

    async def asyncTearDown(self) -> None:
        await fpl_api._client.aclose()
        fpl_api._client = None
        fpl_api._cache.clear()


class ManagerTests(FplTestCase):
    async def test_summary_history_and_gameweek_benchmarks(self) -> None:
        self.serve(
            {"/entry/7/": ENTRY, "/entry/7/history/": HISTORY, "/bootstrap-static/": BOOTSTRAP}
        )
        out = await fpl_api.get_manager(7)
        self.assertEqual(out["team_name"], "Silva's XI")
        self.assertEqual((out["gw_average"], out["gw_highest"]), (52, 121))
        self.assertEqual(out["gw_history"][0]["transfers_cost"], 4)
        self.assertEqual(out["gw_history"][0]["points_on_bench"], 0)

    async def test_before_the_first_gameweek_benchmarks_are_empty(self) -> None:
        self.serve(
            {
                "/entry/7/": {**ENTRY, "current_event": None},
                "/entry/7/history/": {"current": []},
                "/bootstrap-static/": BOOTSTRAP,
            }
        )
        out = await fpl_api.get_manager(7)
        self.assertEqual((out["gw_average"], out["gw_history"]), (None, []))

    async def test_responses_are_cached(self) -> None:
        hits = self.serve(
            {"/entry/7/": ENTRY, "/entry/7/history/": HISTORY, "/bootstrap-static/": BOOTSTRAP}
        )
        await fpl_api.get_manager(7)
        await fpl_api.get_manager(7)
        self.assertEqual(len(hits), 3)


class SquadTests(FplTestCase):
    async def test_picks_are_merged_with_player_team_and_position(self) -> None:
        self.serve(
            {"/entry/7/": ENTRY, "/bootstrap-static/": BOOTSTRAP, "/entry/7/event/15/picks/": PICKS}
        )
        out = await fpl_api.get_squad(7)
        saka, unknown = out["picks"]
        self.assertEqual((out["gw"], out["active_chip"]), (15, "bboost"))
        self.assertEqual(
            (saka["player_name"], saka["team_short"], saka["team_code"], saka["position_type"]),
            ("Saka", "ARS", 3, "MID"),
        )
        self.assertEqual((saka["is_captain"], saka["multiplier"], saka["status"]), (True, 2, "d"))
        self.assertEqual(saka["news"], "Knock - 75% chance of playing")
        self.assertEqual((unknown["player_name"], unknown["status"]), ("Unknown", "a"))

    async def test_no_current_gameweek_means_no_picks_request(self) -> None:
        hits = self.serve(
            {"/entry/7/": {**ENTRY, "current_event": None}, "/bootstrap-static/": BOOTSTRAP}
        )
        out = await fpl_api.get_squad(7)
        self.assertEqual(out, {"picks": [], "active_chip": None, "gw": None})
        self.assertEqual(sorted(hits), ["/bootstrap-static/", "/entry/7/"])


class ErrorTests(FplTestCase):
    async def test_unknown_manager_is_a_value_error(self) -> None:
        self.serve({"/entry/7/": 404, "/entry/7/history/": 404, "/bootstrap-static/": BOOTSTRAP})
        with self.assertRaisesRegex(ValueError, "not found"):
            await fpl_api.get_manager(7)

    async def test_server_error_is_a_runtime_error(self) -> None:
        self.serve({"/bootstrap-static/": 503})
        with self.assertRaisesRegex(RuntimeError, "503"):
            await fpl_api.get_bootstrap()

    async def test_network_failure_is_a_runtime_error(self) -> None:
        self.serve({"/bootstrap-static/": httpx.ConnectError("refused")})
        with self.assertRaisesRegex(RuntimeError, "unreachable"):
            await fpl_api.get_bootstrap()

    async def test_maintenance_page_is_an_outage_not_a_missing_manager(self) -> None:
        def maintenance(_request):
            return httpx.Response(200, text="<html>The game is being updated</html>")

        fpl_api._client = httpx.AsyncClient(
            base_url=fpl_api.FPL_BASE, transport=httpx.MockTransport(maintenance)
        )
        with self.assertRaises(RuntimeError):
            await fpl_api.get_bootstrap()

    async def test_failures_are_not_cached(self) -> None:
        self.serve({"/bootstrap-static/": 503})
        with self.assertRaises(RuntimeError):
            await fpl_api.get_bootstrap()
        await fpl_api._client.aclose()
        self.serve({"/bootstrap-static/": BOOTSTRAP})
        self.assertEqual(await fpl_api.get_bootstrap(), BOOTSTRAP)


def _player(first: str, last: str, team: int = 1, **changes) -> dict:
    stats = dict.fromkeys(fpl_api._SEASON_STATS, 0)
    names = {
        "first_name": first,
        "second_name": last,
        "web_name": last,
        "known_name": "",
        "team": team,
    }
    return {**stats, **names, "status": "a", "news": "", "news_added": None, **changes}


class PlayerFactsTests(FplTestCase):
    def setUp(self) -> None:
        super().setUp()
        injury = {"status": "i", "news": "Thigh injury", "news_added": "2026-10-21T20:30:09Z"}
        left = {"status": "u", "news": "Has joined Al Hilal", "news_added": "2026-08-01T09:00:00Z"}
        unregistered = {**left, "news": "not included in squad."}
        self.serve(
            {
                "/bootstrap-static/": {
                    "teams": [{"id": 1, "name": "Arsenal"}, {"id": 2, "name": "Man City"}],
                    "elements": [
                        _player("Tatsuhiro", "Sakamoto", team=2, minutes=919),
                        _player("Bukayo", "Saka", minutes=596, goals_scored=3, **injury),
                        _player("Martin", "Ødegaard"),
                        _player("Gabriel", "Martinelli", **left),
                        _player("João Pedro", "da Costa", team=2, minutes=9, known_name="Costinha"),
                        _player("João Pedro", "de Jesus", team=2, known_name="João Pedro"),
                        _player("Ben", "Silva", team=2, minutes=1, **unregistered),
                        _player("Bernardo", "Silva", team=2, minutes=2),
                        _player("Pascal", "Groß", team=2),
                    ],
                }
            }
        )

    async def test_the_exact_name_comes_first_with_status_and_totals(self) -> None:
        saka, other = await fpl_api.find_players("Saka")
        self.assertEqual(other["name"], "Tatsuhiro Sakamoto")
        self.assertEqual((saka["club"], saka["availability"]), ("Arsenal", "injured"))
        self.assertEqual((saka["news"], saka["news_date"]), ("Thigh injury", "2026-10-21"))
        self.assertEqual(saka["premier_league_this_season"]["goals_scored"], 3)

    async def test_the_name_a_player_goes_by_comes_first(self) -> None:
        found = await fpl_api.find_players("João Pedro")
        self.assertEqual([p["name"] for p in found], ["João Pedro", "Costinha"])

    async def test_the_regular_starter_comes_first_among_namesakes(self) -> None:
        found = await fpl_api.find_players("Silva")
        self.assertEqual([p["name"] for p in found], ["Bernardo Silva", "Ben Silva"])

    async def test_names_match_without_special_letters(self) -> None:
        for name in ["martin odegaard", "Gross", "Pascal-Gross"]:
            self.assertEqual(len(await fpl_api.find_players(name)), 1, name)
        self.assertEqual(await fpl_api.find_players("Salah"), [])
        with self.assertRaises(ValueError):
            await fpl_api.find_players(" ")

    async def test_a_player_who_left_is_not_shown_at_the_old_club(self) -> None:
        [player] = await fpl_api.find_players("Martinelli")
        self.assertNotIn("club", player)
        self.assertEqual(player["last_premier_league_club"], "Arsenal")
        self.assertEqual(player["news"], "Has joined Al Hilal")

    async def test_absences_list_only_that_clubs_unavailable_players(self) -> None:
        self.assertEqual(
            [p["name"] for p in await fpl_api.get_absences("arsenal")], ["Bukayo Saka"]
        )
        self.assertEqual([p["name"] for p in await fpl_api.get_absences("Man City")], ["Ben Silva"])

    async def test_an_unknown_club_lists_the_valid_names(self) -> None:
        with self.assertRaisesRegex(ValueError, "Arsenal, Man City"):
            await fpl_api.get_absences("Manchester City")


if __name__ == "__main__":
    unittest.main()
