"""Tests for the bracket team-fill: the finished-group resolver and the overlay."""

import os
import sys
import unittest

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from scripts.fill_bracket import _resolve_finished_groups, _resolve_third_places  # noqa: E402
from src.bracket import _apply_resolved_overlay  # noqa: E402


def _fx(stage, home, away):
    return {
        "stage": stage,
        "home_team": home,
        "home_team_id": 1,
        "home_team_tla": (home or "")[:3].upper() or None,
        "home_team_crest": f"http://x/{home}.svg" if home else None,
        "away_team": away,
        "away_team_id": 2,
        "away_team_tla": (away or "")[:3].upper() or None,
        "away_team_crest": f"http://x/{away}.svg" if away else None,
    }


def _entry(group, position, team, team_id, played=3, tla=None, crest=None):
    return {
        "group": group,
        "position": position,
        "team": team,
        "team_id": team_id,
        "team_tla": tla or team[:3].upper(),
        "team_crest": crest or f"https://crests.football-data.org/{team_id}.svg",
        "played": played,
    }


class ResolveFinishedGroupsTest(unittest.TestCase):
    def test_finished_group_yields_winner_and_runner_up(self):
        standings = [
            _entry("GROUP_A", 1, "Mexico", 769, tla="MEX"),
            _entry("GROUP_A", 2, "South Africa", 774, tla="RSA"),
            _entry("GROUP_A", 3, "South Korea", 772),
            _entry("GROUP_A", 4, "Czechia", 798),
        ]
        self.assertEqual(
            _resolve_finished_groups(standings),
            {
                "1A": {
                    "name": "Mexico",
                    "id": 769,
                    "tla": "MEX",
                    "crest": "https://crests.football-data.org/769.svg",
                },
                "2A": {
                    "name": "South Africa",
                    "id": 774,
                    "tla": "RSA",
                    "crest": "https://crests.football-data.org/774.svg",
                },
            },
        )

    def test_unfinished_group_is_skipped(self):
        standings = [
            _entry("GROUP_B", 1, "Z", 5, played=3),
            _entry("GROUP_B", 2, "W", 6, played=2),  # still one match to play
            _entry("GROUP_B", 3, "V", 7, played=3),
            _entry("GROUP_B", 4, "U", 8, played=3),
        ]
        self.assertEqual(_resolve_finished_groups(standings), {})

    def test_only_winner_and_runner_up_slots_are_emitted(self):
        standings = [_entry("GROUP_C", i, f"T{i}", i) for i in range(1, 5)]
        out = _resolve_finished_groups(standings)
        self.assertEqual(set(out), {"1C", "2C"})

    def test_handles_space_separated_group_label_from_live_api(self):
        # Football-Data returns "GROUP A" (space), not "GROUP_A".
        standings = [
            _entry("GROUP A", 1, "Mexico", 769),
            _entry("GROUP A", 2, "South Africa", 774),
            _entry("GROUP A", 3, "South Korea", 772),
            _entry("GROUP A", 4, "Czechia", 798),
        ]
        self.assertEqual(set(_resolve_finished_groups(standings)), {"1A", "2A"})


class ResolveThirdPlacesTest(unittest.TestCase):
    def test_third_place_is_the_group_winners_r32_opponent(self):
        # 1E -> 3rd-1 and 1A -> 3rd-3 per the routing in fill_bracket.
        seeds = {
            "1E": {"name": "Germany", "id": 759, "tla": "GER", "crest": "x"},
            "1A": {"name": "Mexico", "id": 769, "tla": "MEX", "crest": "x"},
        }
        fixtures = [
            _fx("LAST_32", "Germany", "Paraguay"),
            _fx("LAST_32", "Ecuador", "Mexico"),  # winner can be the away side
            _fx("GROUP_STAGE", "Germany", "Spain"),  # ignored: not R32
        ]
        out = _resolve_third_places(seeds, fixtures)
        self.assertEqual(out["3rd-1"]["name"], "Paraguay")
        self.assertEqual(out["3rd-1"]["tla"], "PAR")
        self.assertEqual(out["3rd-3"]["name"], "Ecuador")

    def test_skips_unresolved_winners_and_tbd_fixtures(self):
        seeds = {"1E": {"name": "Germany", "id": 759, "tla": "GER", "crest": "x"}}
        # Germany's R32 tie still has a TBD opponent -> nothing to resolve.
        out = _resolve_third_places(seeds, [_fx("LAST_32", "Germany", None)])
        self.assertEqual(out, {})


class ApplyResolvedOverlayTest(unittest.TestCase):
    def test_replaces_resolved_seeds_and_keeps_others(self):
        matches = {
            "r32_1": {"home": "2A", "away": "2B", "id": "r32_1"},
            "r32_2": {"home": "1E", "away": "3rd-1", "id": "r32_2"},
        }
        team_ids = {"2A": -1, "2B": -1, "1E": -1, "3rd-1": -1}
        team_meta: dict[str, dict[str, str]] = {}
        resolved = {
            "2A": {"name": "Mexico", "id": 769, "tla": "MEX", "crest": "http://x/769.svg"},
            "1E": {"name": "Spain", "id": 760, "tla": "ESP", "crest": "http://x/760.svg"},
        }

        _apply_resolved_overlay(resolved, matches, team_ids, team_meta)

        self.assertEqual(matches["r32_1"]["home"], "Mexico")
        self.assertEqual(matches["r32_2"]["home"], "Spain")
        self.assertEqual(matches["r32_1"]["away"], "2B")  # unresolved stays a seed
        self.assertEqual(matches["r32_2"]["away"], "3rd-1")
        self.assertEqual(team_ids["Mexico"], 769)
        self.assertEqual(team_ids["2A"], -1)  # original seed entry untouched
        self.assertEqual(team_meta["Mexico"], {"tla": "MEX", "crest": "http://x/769.svg"})
        self.assertNotIn("2A", team_meta)  # seeds carry no metadata

    def test_falls_back_to_name_when_tla_missing(self):
        matches = {"r32_1": {"home": "2A", "away": "2B", "id": "r32_1"}}
        team_ids = {"2A": -1, "2B": -1}
        team_meta: dict[str, dict[str, str]] = {}
        _apply_resolved_overlay({"2A": {"name": "Mexico", "id": 769}}, matches, team_ids, team_meta)
        self.assertEqual(team_meta["Mexico"], {"tla": "Mexico", "crest": ""})

    def test_skips_incomplete_entries(self):
        matches = {"r32_1": {"home": "2A", "away": "2B", "id": "r32_1"}}
        team_ids = {"2A": -1, "2B": -1}
        _apply_resolved_overlay({"2A": {"name": None, "id": 1}}, matches, team_ids, {})
        self.assertEqual(matches["r32_1"]["home"], "2A")  # unchanged


if __name__ == "__main__":
    unittest.main()
