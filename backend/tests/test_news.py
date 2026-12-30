"""Tests for the news tool's filter pipeline.

We mock `_fetch_feed_set` to supply canned articles so we can exercise the
keyword/team/sort/limit logic without touching the network.
"""

from __future__ import annotations

import asyncio
import os
import sys
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from backend.src.tools import news  # noqa: E402


def _days_ago(days: int) -> str:
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


def _article(
    title: str = "",
    description: str = "",
    published: str | None = None,
    source: str = "bbc",
    link: str | None = None,
) -> dict:
    published = datetime.now(UTC).isoformat() if published is None else published
    return {
        "title": title,
        "description": description,
        "published": published,
        "link": link or f"https://example.com/{title.replace(' ', '-')}",
        "source": source,
    }


class LeagueFeedTests(unittest.IsolatedAsyncioTestCase):
    async def test_league_sections_widen_the_pool_but_are_still_filtered(self) -> None:
        articles = [
            _article(title="Barcelona beat Getafe", link="https://x/1"),
            _article(title="Chelsea 5-1 Bournemouth", link="https://x/2"),
        ]
        fetch = AsyncMock(return_value=(articles, []))
        with patch.object(news, "_fetch_feed_set", fetch):
            out = await news.get_news(competition="la_liga", limit=50)
        self.assertEqual([a["link"] for a in out["articles"]], ["https://x/1"])
        self.assertEqual(
            fetch.call_args.args[0], list(news.RSS_FEEDS.items()) + news.LEAGUE_FEEDS["la_liga"]
        )

    async def test_source_filter_keeps_that_outlets_section(self) -> None:
        fetch = AsyncMock(return_value=([], []))
        with patch.object(news, "_fetch_feed_set", fetch):
            await news.get_news(source="guardian", competition="la_liga")
        self.assertEqual(
            fetch.call_args.args[0],
            [("guardian", news.RSS_FEEDS["guardian"]), *news.LEAGUE_FEEDS["la_liga"]],
        )

    async def test_stories_older_than_a_month_are_dropped(self) -> None:
        articles = [
            _article(title="Mourinho farewell", published=_days_ago(45)),
            _article(title="Last month", published=_days_ago(29)),
            _article(title="Undated", published=""),
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_news(limit=50)
        self.assertEqual(sorted(a["title"] for a in out["articles"]), ["Last month", "Undated"])


class FetchFeedSetTests(unittest.IsolatedAsyncioTestCase):
    async def test_a_cancelled_feed_is_skipped_not_fatal(self) -> None:
        async def fetch(url: str) -> list[dict]:
            if url == "cancelled":
                raise asyncio.CancelledError
            return [_article("Kept story")]

        feeds = [("bbc", "ok"), ("sky", "cancelled")]
        with patch.object(news, "_fetch_rss", fetch):
            articles, failed_sources = await news._fetch_feed_set(feeds)

        self.assertEqual([a["title"] for a in articles], ["Kept story"])
        self.assertEqual(articles[0]["source"], "bbc")
        self.assertEqual(failed_sources, ["sky"])

    async def test_every_feed_failing_is_an_outage_not_an_empty_day(self) -> None:
        with patch.object(news, "_fetch_rss", AsyncMock(side_effect=OSError("down"))):
            for lookup in (news.get_news(), news.get_transfer_news(), news.get_match_reports()):
                with self.assertRaises(news.NewsUnavailableError), self.assertLogs() as logs:
                    await lookup
                self.assertIn("Failed to fetch bbc: down", "\n".join(logs.output))

    async def test_working_feeds_without_stories_are_an_empty_day(self) -> None:
        with patch.object(news, "_fetch_rss", AsyncMock(return_value=[])):
            self.assertEqual(
                await news.get_news(), {"articles": [], "count": 0, "failed_sources": []}
            )

    async def test_every_lookup_names_the_outlets_it_could_not_read(self) -> None:
        async def fetch(url: str) -> list[dict]:
            if "guardian" in url or "skysports" in url:
                raise OSError("down")
            return []

        with patch.object(news, "_fetch_rss", fetch):
            for lookup in (
                news.get_news(competition="la_liga"),
                news.get_transfer_news(),
                news.get_match_reports(),
            ):
                out = await lookup
                self.assertEqual(out["failed_sources"], ["guardian", "skysports"])

    async def test_an_outlet_is_named_even_if_only_its_league_section_failed(self) -> None:
        async def fetch(url: str) -> list[dict]:
            if "laligafootball" in url:
                raise OSError("down")
            return []

        with patch.object(news, "_fetch_rss", fetch):
            out = await news.get_news(competition="la_liga")
        self.assertEqual(out["failed_sources"], ["guardian"])


class GetNewsTests(unittest.IsolatedAsyncioTestCase):
    async def _call(self, articles: list[dict], **kwargs):
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            return await news.get_news(**kwargs)

    async def test_filters_by_competition_keywords(self) -> None:
        articles = [
            _article(title="Liverpool win"),
            _article(title="Real Madrid draw"),
            _article(title="Premier League roundup"),
        ]
        out = await self._call(articles, competition="premier_league")
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Liverpool win", titles)
        self.assertIn("Premier League roundup", titles)
        self.assertNotIn("Real Madrid draw", titles)

    async def test_club_in_title_matches_but_in_description_does_not(self) -> None:
        # A club named in the title means the article is about that club; a club
        # mentioned only in the body is usually incidental (a WC story, a roundup).
        articles = [
            _article(title="Napoli sign a new striker"),  # club in title -> kept
            _article(
                title="Scotland's McTominay shines at the World Cup",
                description="The Napoli midfielder was the standout.",  # club in body only -> dropped
            ),
        ]
        out = await self._call(articles, competition="serie_a")
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Napoli sign a new striker", titles)
        self.assertNotIn("Scotland's McTominay shines at the World Cup", titles)

    async def test_uefa_no_longer_leaks_into_champions_league(self) -> None:
        articles = [
            _article(title="Champions League final preview"),  # name -> kept
            _article(title="UEFA Nations League roundup"),  # was leaking via "uefa" -> dropped
        ]
        out = await self._call(articles, competition="champions_league")
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Champions League final preview", titles)
        self.assertNotIn("UEFA Nations League roundup", titles)

    async def test_excludes_womens_and_roundups_from_league_tabs(self) -> None:
        articles = [
            _article(title="Bayern beat Dortmund 2-1"),  # real Bundesliga -> kept
            _article(
                title="Lyon win again",
                description="Women's Champions League holders Lyon advance.",  # women's -> dropped
            ),
            _article(
                title="Men's transfer window: deals from Europe's top five leagues"
            ),  # roundup -> dropped
        ]
        out = await self._call(articles, competition="bundesliga")
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Bayern beat Dortmund 2-1", titles)
        self.assertNotIn("Lyon win again", titles)
        self.assertNotIn("Men's transfer window: deals from Europe's top five leagues", titles)

    async def test_negative_pass_does_not_touch_transfer_news(self) -> None:
        # The cross-league roundup belongs in the transfer-news view (no competition filter).
        articles = [
            _article(title="Transfer window: all deals from Europe's top five leagues"),
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_transfer_news()
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Transfer window: all deals from Europe's top five leagues", titles)

    async def test_world_cup_competition_is_wc_only(self) -> None:
        articles = [
            _article(title="Brazil reach World Cup last 16"),  # title hit
            _article(
                title="England vs Ghana", description="Their World Cup Group L clash."
            ),  # desc hit
            _article(title="CONCACAF Gold Cup final set"),  # was leaking via "concacaf"
            _article(
                title="Friendly roundup", description="National team friendlies wrap up."
            ),  # via "national team"
            _article(title="Arsenal complete £80m signing"),  # generic football
        ]
        out = await self._call(articles, competition="world_cup")
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Brazil reach World Cup last 16", titles)
        self.assertIn("England vs Ghana", titles)
        self.assertNotIn("CONCACAF Gold Cup final set", titles)
        self.assertNotIn("Friendly roundup", titles)
        self.assertNotIn("Arsenal complete £80m signing", titles)

    async def test_filters_by_search_term_case_insensitive(self) -> None:
        articles = [
            _article(title="Salah scores hat-trick"),
            _article(title="Bayern win"),
        ]
        out = await self._call(articles, search_term="SALAH")
        self.assertEqual(len(out["articles"]), 1)
        self.assertIn("Salah", out["articles"][0]["title"])

    async def test_sorts_by_published_desc(self) -> None:
        articles = [
            _article(title="old", published=_days_ago(9)),
            _article(title="new", published=_days_ago(1)),
            _article(title="mid", published=_days_ago(5)),
        ]
        out = await self._call(articles)
        self.assertEqual([a["title"] for a in out["articles"]], ["new", "mid", "old"])

    async def test_limit_clamped_to_max_50(self) -> None:
        articles = [_article(title=f"a{i}") for i in range(60)]
        out = await self._call(articles, limit=999)
        self.assertEqual(len(out["articles"]), 50)
        self.assertEqual(out["count"], 50)

    async def test_unknown_source_raises_value_error(self) -> None:
        with self.assertRaises(ValueError):
            await news.get_news(source="bogus")


class GetTransferNewsTests(unittest.IsolatedAsyncioTestCase):
    async def test_filters_by_transfer_keywords(self) -> None:
        articles = [
            _article(title="Real Madrid signs new forward"),
            _article(title="Liverpool win 3-0"),
            _article(title="Saka contract extension talks"),
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_transfer_news()
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Real Madrid signs new forward", titles)
        self.assertIn("Saka contract extension talks", titles)
        self.assertNotIn("Liverpool win 3-0", titles)

    async def test_ignores_substrings_descriptions_and_sign_up(self) -> None:
        articles = [
            _article(title="Slegers feels support from Arsenal hierarchy"),
            _article(title="Etihad statements appear to contradict City defence"),
            _article(title="How do teams deal with longer international window?"),
            _article(title="City verdict explained", description="transfer target fee"),
            _article(title="Sign up for the Football Daily newsletter"),
            _article(title="Sign-up offer for season tickets"),
            _article(title="Medical staff concern over injury"),
            _article(title="Chiesa eyes Liverpool exit - Saturday's gossip"),
            _article(title="Arsenal complete loan move for winger"),
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_transfer_news(limit=50)
        self.assertEqual(
            sorted(a["title"] for a in out["articles"]),
            [
                "Arsenal complete loan move for winger",
                "Chiesa eyes Liverpool exit - Saturday's gossip",
            ],
        )


class TransferVocabularyTests(unittest.IsolatedAsyncioTestCase):
    async def test_matches_core_transfer_phrasings(self) -> None:
        titles = [
            "Liverpool sign Isak",
            "Isak completes move to Liverpool",
            "Arsenal agree terms with Saliba",
            "Seven smart deadline day deals",
            "Chelsea swoop for free agent",
            "Kane rumours: release clause revealed",
        ]
        with patch.object(
            news,
            "_fetch_feed_set",
            new=AsyncMock(return_value=([_article(title=t) for t in titles], [])),
        ):
            out = await news.get_transfer_news(limit=50)
        self.assertEqual(out["count"], len(titles))

    async def test_team_filter_applies_after_title_match(self) -> None:
        articles = [
            _article(title="Arsenal sign winger"),
            _article(title="Chelsea sign striker"),
            _article(title="Arsenal draw 1-1", description="transfer"),
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_transfer_news(team="arsenal")
        self.assertEqual([a["title"] for a in out["articles"]], ["Arsenal sign winger"])


class GetMatchReportsTests(unittest.IsolatedAsyncioTestCase):
    async def test_matches_score_pattern_in_title(self) -> None:
        articles = [
            _article(title="Arsenal 3-1 Chelsea"),  # score pattern
            _article(title="Match report: City stumble"),  # keyword
            _article(title="Pre-match build-up"),  # neither
        ]
        with patch.object(news, "_fetch_feed_set", new=AsyncMock(return_value=(articles, []))):
            out = await news.get_match_reports()
        titles = [a["title"] for a in out["articles"]]
        self.assertIn("Arsenal 3-1 Chelsea", titles)
        self.assertIn("Match report: City stumble", titles)
        self.assertNotIn("Pre-match build-up", titles)


class ParseRssItemsTests(unittest.TestCase):
    def test_html_description_becomes_spaced_plain_text(self) -> None:
        # Shape of a Guardian live-blog item: nested block tags and entities.
        rss = (
            b"<rss><channel><item><title>England v Spain</title>"
            b"<description>&lt;ul&gt;&lt;li&gt;&lt;p&gt;Updates from the kick-off&lt;/p&gt;"
            b"&lt;/li&gt;&lt;li&gt;&lt;p&gt;&lt;a href='x'&gt;Live scoreboard&lt;/a&gt; "
            b"| Rice &amp;amp; Saka&lt;/p&gt;&lt;/li&gt;&lt;/ul&gt;</description>"
            b"</item></channel></rss>"
        )
        [item] = news._parse_rss_items(rss)
        self.assertEqual(
            item["description"], "Updates from the kick-off Live scoreboard | Rice & Saka"
        )


class ParseRssEmptyFieldsTests(unittest.TestCase):
    def test_empty_title_and_link_become_empty_strings(self) -> None:
        # ElementTree gives None for <title/>; downstream code calls .lower() on titles.
        [item] = news._parse_rss_items(
            b"<rss><channel><item><title/><link/><description/></item></channel></rss>"
        )
        self.assertEqual((item["title"], item["link"]), ("", ""))


class ParseDateTests(unittest.TestCase):
    def test_numeric_offset_is_converted_to_utc(self) -> None:
        self.assertEqual(
            news._parse_date("Mon, 23 Jun 2025 14:30:00 +0100"), "2025-06-23T13:30:00+00:00"
        )

    def test_gmt(self) -> None:
        self.assertEqual(
            news._parse_date("Mon, 23 Jun 2025 14:30:00 GMT"), "2025-06-23T14:30:00+00:00"
        )

    def test_bst_is_not_left_zoneless(self) -> None:
        # Sky Sports' format; parsedate_to_datetime alone returns a naive datetime.
        self.assertEqual(
            news._parse_date("Fri, 02 Oct 2026 12:00:00 BST"), "2026-10-02T11:00:00+00:00"
        )

    def test_mixed_zones_sort_chronologically(self) -> None:
        espn = news._parse_date("Fri, 2 Oct 2026 21:27:30 EST")  # 01:27 UTC next day
        bbc = news._parse_date("Fri, 02 Oct 2026 22:30:24 GMT")
        self.assertGreater(espn, bbc)

    def test_est_label_follows_new_york_daylight_saving(self) -> None:
        # ESPN labels Eastern time "EST" year-round; October is EDT (UTC-4).
        self.assertEqual(
            news._parse_date("Fri, 2 Oct 2026 22:06:26 EST"), "2026-10-03T02:06:26+00:00"
        )
        self.assertEqual(
            news._parse_date("Fri, 4 Dec 2026 22:06:26 EST"), "2026-12-05T03:06:26+00:00"
        )

    def test_iso_8601_with_z(self) -> None:
        self.assertEqual(news._parse_date("2026-06-23T14:00:00Z"), "2026-06-23T14:00:00+00:00")

    def test_zoneless_iso_is_treated_as_utc(self) -> None:
        self.assertEqual(news._parse_date("2026-06-23T14:00:00"), "2026-06-23T14:00:00+00:00")

    def test_empty_returns_empty(self) -> None:
        self.assertEqual(news._parse_date(""), "")

    def test_garbage_returns_empty(self) -> None:
        # Unparseable -> "" so the frontend omits the date instead of "Invalid Date".
        self.assertEqual(news._parse_date("not a date"), "")
