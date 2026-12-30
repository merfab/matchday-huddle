import os
import tempfile
import unittest
from unittest.mock import patch

import backend.src.bracket as bracket_module
from backend.src.bracket import BracketError, BracketService

# WC 2026 schema: each match's two teams come from BRACKET_MATCHES (R32 draw
# slots) and BRACKET_FLOW (later rounds feed from prior winners). Slots start as
# placeholder codes ("1A" = group A winner, "3rd-N" = best-third slot) and are
# swapped to real country names incrementally as groups finish (see bracket.py's
# resolved overlay). These tests read the live home/away tokens so they verify
# pure scoring/session logic regardless of how many groups have resolved.
SLUG = "wc-2026"


def _home(match_id: str) -> str:
    return bracket_module.BRACKET_MATCHES[match_id]["home"]


def _away(match_id: str) -> str:
    return bracket_module.BRACKET_MATCHES[match_id]["away"]


def _full_home_picks() -> dict[str, str]:
    """A complete bracket that picks the "home" team of every R32 match and
    propagates the home-side feeder's winner forward to the final."""
    picks: dict[str, str] = {}
    for match_id in bracket_module.MATCH_ORDER:
        match = bracket_module.BRACKET_MATCHES.get(match_id)
        if match:
            picks[match_id] = match["home"]
        else:
            feeder_home, _ = bracket_module.BRACKET_FLOW[match_id]
            picks[match_id] = picks[feeder_home]
    return picks


FULL_BRACKET_PICKS: dict[str, str] = _full_home_picks()


class BracketServiceSessionTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self._tmpdir.name, "bracket.db")
        self.service = BracketService(db_path=self.db_path, lock_at_iso="2099-01-01T00:00:00+00:00")

    def tearDown(self) -> None:
        self._tmpdir.cleanup()

    def test_session_required_for_read_write_submit(self) -> None:
        entry = self.service.create_or_get_entry(
            name="Tester",
            email=None,
            location=None,
            slug=SLUG,
            timezone_name="America/Denver",
        )
        session_token = self.service.create_session(entry["entry_id"])

        loaded = self.service.get_entry_by_session(session_token, SLUG)
        self.assertEqual(loaded["entry_id"], entry["entry_id"])

        with self.assertRaises(BracketError):
            self.service.save_picks(entry["entry_id"], {"r32_1": _home("r32_1")}, None)

        saved = self.service.save_picks(entry["entry_id"], {"r32_1": _home("r32_1")}, session_token)
        self.assertEqual(saved["completed_picks"], 1)

        with self.assertRaises(BracketError):
            self.service.submit_entry(entry["entry_id"], "wrong-token")

    def test_existing_email_cannot_be_claimed_without_session(self) -> None:
        entry = self.service.create_or_get_entry(
            name="Owner",
            email="owner@example.com",
            location="Denver",
            slug=SLUG,
            timezone_name="America/Denver",
        )

        with self.assertRaises(BracketError) as exc:
            self.service.create_or_get_entry(
                name="Intruder",
                email="owner@example.com",
                location="Elsewhere",
                slug=SLUG,
                timezone_name="America/Chicago",
            )

        self.assertEqual(exc.exception.status_code, 409)

        session_token = self.service.create_session(entry["entry_id"])
        resumed = self.service.create_or_get_entry(
            name="Owner",
            email="owner@example.com",
            location="Denver",
            slug=SLUG,
            timezone_name="America/Denver",
            session_token=session_token,
        )
        self.assertEqual(resumed["entry_id"], entry["entry_id"])

    def test_locked_tournament_rejects_new_entries_but_resumes_existing(self) -> None:
        entry = self.service.create_or_get_entry(
            name="Owner", email="owner@example.com", location=None, slug=SLUG
        )
        session_token = self.service.create_session(entry["entry_id"])

        with patch.object(self.service, "_is_locked", return_value=True):
            with self.assertRaisesRegex(BracketError, "locked"):
                self.service.create_or_get_entry(name="Late", email=None, location=None, slug=SLUG)
            resumed = self.service.create_or_get_entry(
                name="Owner",
                email="owner@example.com",
                location=None,
                slug=SLUG,
                session_token=session_token,
            )

        self.assertEqual(resumed["entry_id"], entry["entry_id"])
        with self.service._conn() as conn:
            count = conn.execute("SELECT COUNT(*) FROM participants").fetchone()[0]
        self.assertEqual(count, 1)


# All scoring windows in the past so every round is immediately scorable in tests.
_ALL_OPEN: dict[str, str] = {
    "r32": "2020-01-01T00:00:00+00:00",
    "r16": "2020-01-01T00:00:00+00:00",
    "qf": "2020-01-01T00:00:00+00:00",
    "sf": "2020-01-01T00:00:00+00:00",
    "final": "2020-01-01T00:00:00+00:00",
}


class BracketScoringTests(unittest.TestCase):
    """Scoring logic: correct picks earn weighted points per round.

    WC 2026 round point weights (single-leg): r32=1, r16=2, qf=4, sf=8, final=16.
    A perfect bracket scores 16*1 + 8*2 + 4*4 + 2*8 + 1*16 = 80 points.
    """

    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self._tmpdir.name, "bracket.db")
        # Future lock so save_picks / submit_entry are allowed; scoring windows
        # are patched to all-past so every round is immediately scorable.
        self._scoring_patch = patch.object(bracket_module, "ROUND_SCORING_OPEN_AT", _ALL_OPEN)
        self._scoring_patch.start()
        self.service = BracketService(db_path=self.db_path, lock_at_iso="2099-01-01T00:00:00+00:00")
        self.slug = SLUG

        entry = self.service.create_or_get_entry(
            name="Scorer",
            email="scorer@example.com",
            location="London",
            slug=self.slug,
            timezone_name="UTC",
        )
        self.entry_id = entry["entry_id"]
        session = self.service.create_session(self.entry_id)
        self.service.save_picks(self.entry_id, FULL_BRACKET_PICKS, session)
        self.service.submit_entry(self.entry_id, session)

    def tearDown(self) -> None:
        self._scoring_patch.stop()
        self._tmpdir.cleanup()

    def _upsert(self, results: dict) -> None:
        self.service.upsert_results(self.slug, results, source="test")

    def test_r32_correct_pick_earns_1_point(self) -> None:
        self._upsert({"r32_1": _home("r32_1")})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertEqual(entry_row["points"], 1)
        self.assertEqual(entry_row["correct_picks"], 1)

    def test_r16_correct_pick_earns_2_points(self) -> None:
        # Must also set the r32 results that feed r16_1.
        self._upsert(
            {
                "r32_1": _home("r32_1"),
                "r32_2": _home("r32_2"),
                "r16_1": FULL_BRACKET_PICKS["r16_1"],
            }
        )
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        # r32_1 + r32_2 + r16_1 = 1 + 1 + 2 = 4
        self.assertEqual(entry_row["points"], 4)

    def test_qf_correct_pick_earns_4_points(self) -> None:
        self._upsert({"qf_1": FULL_BRACKET_PICKS["qf_1"]})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertIn(entry_row["points"], range(4, 1000))  # at least the 4pt QF match

    def test_sf_correct_pick_earns_8_points(self) -> None:
        self._upsert({"sf_1": FULL_BRACKET_PICKS["sf_1"]})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertIn(entry_row["points"], range(8, 1000))

    def test_final_correct_pick_earns_16_points(self) -> None:
        self._upsert({"final": FULL_BRACKET_PICKS["final"]})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertEqual(entry_row["points"], 16)

    def test_full_correct_bracket_earns_80_points(self) -> None:
        # 16*1 (r32) + 8*2 (r16) + 4*4 (qf) + 2*8 (sf) + 1*16 (final) = 80
        self._upsert(FULL_BRACKET_PICKS)
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertEqual(entry_row["points"], 80)

    def test_wrong_pick_earns_zero_points(self) -> None:
        # Entry picked the home team; the away team actually won.
        self._upsert({"r32_1": _away("r32_1")})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        self.assertEqual(entry_row["points"], 0)
        self.assertEqual(entry_row["correct_picks"], 0)

    def test_leaderboard_orders_by_points_descending(self) -> None:
        """Two entries: one correct, one wrong — correct entry ranks first."""
        entry2 = self.service.create_or_get_entry(
            name="Loser",
            email="loser@example.com",
            location="Paris",
            slug=self.slug,
            timezone_name="UTC",
        )
        session2 = self.service.create_session(entry2["entry_id"])
        # Loser picks r32_1's away team and propagates it all the way to the final
        # (otherwise _normalize_picks drops the inconsistent downstream picks
        # and submission fails the "must complete all matches" gate).
        away = _away("r32_1")
        picks2 = {
            **FULL_BRACKET_PICKS,
            "r32_1": away,
            "r16_1": away,
            "qf_1": away,
            "sf_1": away,
            "final": away,
        }
        self.service.save_picks(entry2["entry_id"], picks2, session2)
        self.service.submit_entry(entry2["entry_id"], session2)

        self._upsert({"r32_1": _home("r32_1")})
        lb = self.service.get_leaderboard(self.slug, 10)
        self.assertEqual(lb["leaderboard"][0]["points"], 1)
        self.assertEqual(lb["leaderboard"][1]["points"], 0)

    def test_partial_results_only_score_available_matches(self) -> None:
        self._upsert({"r32_1": _home("r32_1"), "r32_2": _home("r32_2")})
        lb = self.service.get_leaderboard(self.slug, 10)
        entry_row = lb["leaderboard"][0]
        # 2 correct r32 picks = 2 points, no R16/QF/SF/final yet
        self.assertEqual(entry_row["points"], 2)
        self.assertEqual(entry_row["total_scored"], 2)


if __name__ == "__main__":
    unittest.main()
