"""Tests for the knockout result recorder's pure mapping/winner logic."""

import os
import sys
import unittest

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from scripts.record_results import _map_results, _team_paths, _winner_team  # noqa: E402

# A tiny bracket: two R32 ties feeding one R16 tie.
MATCHES = {
    "r32_1": {"home": "A", "away": "B", "id": "r32_1"},
    "r32_2": {"home": "C", "away": "D", "id": "r32_2"},
}
FLOW = {"r16_1": ("r32_1", "r32_2")}
ROUND_BY_MATCH = {"r32_1": "r32", "r32_2": "r32", "r16_1": "r16"}


def _fx(stage, status, home, away, winner=None, hp=None, ap=None):
    return {
        "stage": stage,
        "status": status,
        "home_team": home,
        "away_team": away,
        "winner": winner,
        "home_penalties": hp,
        "away_penalties": ap,
    }


class TeamPathsTest(unittest.TestCase):
    def test_path_follows_feeders_forward(self):
        paths = _team_paths(MATCHES, FLOW, ROUND_BY_MATCH)
        self.assertEqual(paths["A"], {"r32": "r32_1", "r16": "r16_1"})
        self.assertEqual(paths["D"], {"r32": "r32_2", "r16": "r16_1"})


class WinnerTeamTest(unittest.TestCase):
    def test_home_and_away_winner(self):
        self.assertEqual(_winner_team(_fx("LAST_32", "FINISHED", "A", "B", "HOME_TEAM")), "A")
        self.assertEqual(_winner_team(_fx("LAST_32", "FINISHED", "A", "B", "AWAY_TEAM")), "B")

    def test_penalty_shootout_decides_a_draw(self):
        fx = _fx("LAST_16", "FINISHED", "A", "C", winner="DRAW", hp=4, ap=2)
        self.assertEqual(_winner_team(fx), "A")

    def test_unfinished_or_undecided_returns_none(self):
        self.assertIsNone(_winner_team(_fx("LAST_32", "IN_PLAY", "A", "B", "HOME_TEAM")))
        self.assertIsNone(_winner_team(_fx("LAST_32", "FINISHED", "A", "B", winner="DRAW")))


class MapResultsTest(unittest.TestCase):
    def setUp(self):
        self.paths = _team_paths(MATCHES, FLOW, ROUND_BY_MATCH)

    def test_maps_finished_knockouts_to_match_ids(self):
        fixtures = [
            _fx("LAST_32", "FINISHED", "A", "B", "HOME_TEAM"),  # r32_1 -> A
            _fx("LAST_32", "FINISHED", "C", "D", "AWAY_TEAM"),  # r32_2 -> D
            _fx("LAST_16", "FINISHED", "A", "D", "AWAY_TEAM"),  # r16_1 -> D
        ]
        self.assertEqual(
            _map_results(fixtures, self.paths),
            {"r32_1": "A", "r32_2": "D", "r16_1": "D"},
        )

    def test_ignores_group_stage_third_place_and_unfinished(self):
        fixtures = [
            _fx("GROUP_STAGE", "FINISHED", "A", "B", "HOME_TEAM"),
            _fx("THIRD_PLACE", "FINISHED", "B", "C", "HOME_TEAM"),
            _fx("LAST_32", "IN_PLAY", "A", "B", "HOME_TEAM"),
        ]
        self.assertEqual(_map_results(fixtures, self.paths), {})

    def test_unmapped_winner_is_dropped_and_warned(self):
        # A feed name we don't know (e.g. "Cote d'Ivoire" vs stored "Ivory Coast")
        # must not silently vanish — it should be dropped *and* logged loudly.
        fixtures = [_fx("LAST_32", "FINISHED", "A", "Zzz", "AWAY_TEAM")]
        with self.assertLogs("scripts.record_results", level="WARNING") as logs:
            self.assertEqual(_map_results(fixtures, self.paths), {})
        self.assertTrue(any("Unmapped" in line and "Zzz" in line for line in logs.output))


if __name__ == "__main__":
    unittest.main()
