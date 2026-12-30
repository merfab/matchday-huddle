"""Tests for the hybrid daily-brief generator (src/daily_brief.py).

Covers the Markdown post-processor (esp. _strip_match_metadata) and the
end-to-end pipeline with the three external pieces mocked: football_api
(fixtures), the Kimi research graph, and the Claude Messages API call.
"""

import os
import re
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

# conftest.py adds backend/ to sys.path for pytest; do it here too so the module
# also runs under `python -m unittest`.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from src import daily_brief  # noqa: E402
from src.daily_brief import _post_process, _strip_match_metadata  # noqa: E402


class StripMatchMetadataTest(unittest.TestCase):
    """Bold match leads trim to just the fixture, dropping group labels, kickoff
    times, and venues, without touching plain takeaway headings."""

    def test_drops_group_label_from_result(self):
        self.assertEqual(
            _strip_match_metadata("**Spain 4–0 Saudi Arabia (Group H).** Lamine Yamal..."),
            "**Spain 4–0 Saudi Arabia.** Lamine Yamal...",
        )

    def test_drops_time_venue_and_group_from_preview(self):
        self.assertEqual(
            _strip_match_metadata(
                "**Argentina vs. Austria, 1:00 p.m. ET, AT&T Stadium, Arlington (Group J).** Both..."
            ),
            "**Argentina vs. Austria.** Both...",
        )

    def test_drops_venue_after_group_on_result(self):
        self.assertEqual(
            _strip_match_metadata(
                "**France 3–1 Senegal (Group I), MetLife Stadium, East Rutherford.**"
            ),
            "**France 3–1 Senegal.**",
        )

    def test_drops_group_and_city_in_single_paren(self):
        self.assertEqual(
            _strip_match_metadata("**Netherlands 5–1 Sweden (Group F, Houston).**"),
            "**Netherlands 5–1 Sweden.**",
        )

    def test_handles_multiword_and_unicode_team_names(self):
        self.assertEqual(
            _strip_match_metadata("**Paraguay 1–0 Türkiye (Group D, San Francisco).**"),
            "**Paraguay 1–0 Türkiye.**",
        )

    def test_leaves_takeaway_heading_untouched(self):
        text = "**Germany end a 12-year knockout drought.** Deniz Undav now..."
        self.assertEqual(_strip_match_metadata(text), text)

    def test_leaves_season_span_untouched(self):
        text = "**Arsenal's 2026-27 kit (leaked).** Fans..."
        self.assertEqual(_strip_match_metadata(text), text)

    def test_leaves_fixture_without_metadata_untouched(self):
        text = "**Spain 4–0 Saudi Arabia.**"
        self.assertEqual(_strip_match_metadata(text), text)

    def test_trims_every_match_in_a_list(self):
        text = (
            "- **Egypt 3–1 New Zealand (Group G).** New Zealand...\n"
            "- **Belgium 0–0 Iran (Group G).** A red card..."
        )
        expected = (
            "- **Egypt 3–1 New Zealand.** New Zealand...\n- **Belgium 0–0 Iran.** A red card..."
        )
        self.assertEqual(_strip_match_metadata(text), expected)


class PostProcessTest(unittest.TestCase):
    def test_collapses_em_dashes_to_commas(self):
        out = _post_process("Germany advanced — Spain crashed out.")
        self.assertNotIn("—", out)
        self.assertIn("Germany advanced, Spain crashed out.", out)

    def test_strips_cite_tags_keeps_text(self):
        out = _post_process('Brazil won <cite index="1">2-0</cite>.')
        self.assertNotIn("<cite", out)
        self.assertIn("Brazil won 2-0.", out)

    def test_preserves_score_en_dashes_and_compound_hyphens(self):
        out = _post_process("**Brazil 1–1 Morocco.** A first-ever result.")
        self.assertIn("1–1", out)
        self.assertIn("first-ever", out)

    def test_output_ends_with_single_newline(self):
        self.assertTrue(_post_process("text").endswith("\n"))

    def test_splits_two_leads_crammed_into_one_bullet(self):
        merged = (
            "- **Raphinha fitness concern for Brazil.**Raphinha picked up a knock against "
            "Haiti.**Canada's historic first win.** Jonathan David hit a hat-trick."
        )
        out = _post_process(merged)
        lines = [ln for ln in out.split("\n") if ln.startswith("- ")]
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("- **Raphinha fitness concern for Brazil.** Raphinha"))
        self.assertTrue(lines[1].startswith("- **Canada's historic first win.** Jonathan"))

    def test_adds_missing_space_after_glued_lead(self):
        out = _post_process("- **Norway 3–2 Senegal.**Haaland scored twice.")
        self.assertIn("**Norway 3–2 Senegal.** Haaland", out)

    def test_well_formed_multi_bullet_brief_is_unchanged(self):
        brief = (
            "## Yesterday's results\n\n"
            "- **Algeria 2–1 Jordan.** A second-half comeback.\n\n"
            "- **Norway 3–2 Senegal.** Haaland brace.\n\n"
            "## Top stories\n\n"
            "- **Messi breaks the record.** Two goals against Austria.\n"
        )
        # Each bullet already has one lead, so split/glue are no-ops (only trailing newline normalized).
        self.assertEqual(_post_process(brief), brief.strip() + "\n")


class FixtureDateScopingTest(unittest.TestCase):
    def test_local_date_uses_european_day(self):
        from datetime import date

        # 21:00 UTC (22:00 BST) on a September night stays on the same day; 23:30 UTC
        # (00:30 BST) rolls into the next European day.
        self.assertEqual(daily_brief._local_date("2026-09-12T21:00:00Z"), date(2026, 9, 12))
        self.assertEqual(daily_brief._local_date("2026-09-12T23:30:00Z"), date(2026, 9, 13))

    def test_local_date_handles_missing_or_bad_input(self):
        self.assertIsNone(daily_brief._local_date(None))
        self.assertIsNone(daily_brief._local_date("garbage"))


class GenerateBriefTest(unittest.IsolatedAsyncioTestCase):
    def _fake_fixtures(self):
        async def _dashboard(competition, limit_recent=10, limit_upcoming=15, limit_live=20):
            return {
                "recent_fixtures": [
                    {
                        "date": "2026-06-22T15:00:00Z",
                        "home_team": "Brazil",
                        "away_team": "Morocco",
                        "home_score": 1,
                        "away_score": 1,
                    }
                ],
                "upcoming_fixtures": [
                    {
                        "date": "2026-06-23T18:00:00Z",
                        "home_team": "Germany",
                        "away_team": "Curacao",
                        "home_score": None,
                        "away_score": None,
                    }
                ],
            }

        return _dashboard

    def _fake_graph(self, notes="- Brazil 1-1 Morocco: late equalizer."):
        graph = MagicMock()
        graph.ainvoke = AsyncMock(return_value={"messages": [SimpleNamespace(content=notes)]})
        return graph

    def _fake_anthropic(self, text="# Soccer Brief: 2026-06-23\n\nDraft — body."):
        client = MagicMock()
        client.__aenter__ = AsyncMock(return_value=client)
        client.__aexit__ = AsyncMock(return_value=False)
        client.messages.create = AsyncMock(
            return_value=SimpleNamespace(content=[SimpleNamespace(type="text", text=text)])
        )
        return client

    def _fake_kimi_model(self, text=""):
        """Mock the Kimi fallback writer (get_chat_model().ainvoke -> .content)."""
        model = MagicMock()
        model.ainvoke = AsyncMock(return_value=SimpleNamespace(content=text))
        return model

    async def test_pipeline_writes_and_post_processes(self):
        client = self._fake_anthropic()
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", self._fake_fixtures()),
            patch.object(daily_brief, "build_graph", return_value=self._fake_graph()),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
        ):
            out = await daily_brief.generate_brief("2026-06-23")

        client.messages.create.assert_awaited_once()
        self.assertEqual(client.messages.create.call_args.kwargs["model"], daily_brief.WRITER_MODEL)
        user_content = client.messages.create.call_args.kwargs["messages"][0]["content"]
        self.assertIn("Brazil 1-1 Morocco", user_content)
        self.assertIn("late equalizer", user_content)
        self.assertNotIn("—", out)
        self.assertTrue(out.startswith("# Soccer Brief: 2026-06-23"))

    async def test_writer_asked_for_top_stories_only(self):
        # Scores and fixtures live on the league pages; the brief must not repeat them.
        client = self._fake_anthropic()
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", self._fake_fixtures()),
            patch.object(daily_brief, "build_graph", return_value=self._fake_graph()),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
        ):
            await daily_brief.generate_brief("2026-06-23")

        system = client.messages.create.call_args.kwargs["system"]
        self.assertEqual(re.findall(r"^## .+$", system, re.MULTILINE), ["## Top stories"])

    async def test_yesterday_context_excludes_other_days(self):
        async def fixtures(competition, limit_recent=10, limit_upcoming=15, limit_live=20):
            return {
                "recent_fixtures": [
                    {  # London Jun 23 -> yesterday of the Jun 24 brief
                        "date": "2026-06-23T19:00:00Z",
                        "home_team": "Spain",
                        "away_team": "Japan",
                        "home_score": 2,
                        "away_score": 0,
                    },
                    {  # London Jun 22 -> two days ago, must be dropped
                        "date": "2026-06-22T19:00:00Z",
                        "home_team": "Norway",
                        "away_team": "Senegal",
                        "home_score": 3,
                        "away_score": 2,
                    },
                ],
                "upcoming_fixtures": [],
            }

        client = self._fake_anthropic()
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", fixtures),
            patch.object(daily_brief, "build_graph", return_value=self._fake_graph(notes="")),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
        ):
            await daily_brief.generate_brief("2026-06-24")

        user_content = client.messages.create.call_args.kwargs["messages"][0]["content"]
        self.assertIn("Spain 2-0 Japan", user_content)
        self.assertNotIn("Norway 3-2 Senegal", user_content)

    async def test_research_failure_degrades_to_fixtures_only(self):
        broken = MagicMock()
        broken.ainvoke = AsyncMock(side_effect=RuntimeError("kimi down"))
        client = self._fake_anthropic()
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", self._fake_fixtures()),
            patch.object(daily_brief, "build_graph", return_value=broken),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
        ):
            out = await daily_brief.generate_brief("2026-06-23")

        client.messages.create.assert_awaited_once()
        user_content = client.messages.create.call_args.kwargs["messages"][0]["content"]
        self.assertIn("(none)", user_content)
        self.assertTrue(out.strip())

    async def test_falls_back_to_kimi_when_claude_unavailable(self):
        # Claude hits a usage cap; the brief must still publish via Kimi.
        client = self._fake_anthropic()
        client.messages.create = AsyncMock(side_effect=RuntimeError("usage limit reached"))
        kimi = self._fake_kimi_model(
            "# Soccer Brief: 2026-06-23\n\n- **Brazil 1-1 Morocco.** Late equalizer."
        )
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", self._fake_fixtures()),
            patch.object(daily_brief, "build_graph", return_value=self._fake_graph()),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
            patch.object(daily_brief, "get_chat_model", return_value=kimi),
        ):
            out = await daily_brief.generate_brief("2026-06-23")

        kimi.ainvoke.assert_awaited_once()
        self.assertTrue(out.startswith("# Soccer Brief: 2026-06-23"))

    async def test_empty_brief_raises(self):
        # Both writers return empty -> hard failure.
        client = self._fake_anthropic(text="   ")
        kimi = self._fake_kimi_model("   ")
        with (
            patch.object(daily_brief.football_api, "get_dashboard_fixtures", self._fake_fixtures()),
            patch.object(daily_brief, "build_graph", return_value=self._fake_graph()),
            patch.object(daily_brief, "AsyncAnthropic", return_value=client),
            patch.object(daily_brief, "get_chat_model", return_value=kimi),
        ):
            with self.assertRaises(RuntimeError):
                await daily_brief.generate_brief("2026-06-23")


if __name__ == "__main__":
    unittest.main()
