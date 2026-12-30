"""Soccer News Tool.

Fetches soccer news from RSS feeds.
Sources: BBC Sport, ESPN, The Guardian, Sky Sports, plus Guardian/BBC league sections.
"""

import asyncio
import html
import logging
import re
import time
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

logger = logging.getLogger(__name__)
_RSS_CACHE_TTL_SECONDS = 120
_RSS_CACHE_MAX_ENTRIES = 128

RSS_FEEDS = {
    "bbc": "https://feeds.bbci.co.uk/sport/football/rss.xml",
    "espn": "https://www.espn.com/espn/rss/soccer/news",
    "guardian": "https://www.theguardian.com/football/rss",
    "skysports": "https://www.skysports.com/rss/11095",
}

# Outlets' league sections widen the pool, mostly for non-English leagues. They cross-post other
# leagues and old stories, so their items go through the same filter as everything else.
LEAGUE_FEEDS: dict[str, list[tuple[str, str]]] = {
    "premier_league": [
        ("bbc", "https://feeds.bbci.co.uk/sport/football/premier-league/rss.xml"),
        ("guardian", "https://www.theguardian.com/football/premierleague/rss"),
    ],
    "la_liga": [
        ("guardian", "https://www.theguardian.com/football/laligafootball/rss"),
    ],
    "bundesliga": [
        ("guardian", "https://www.theguardian.com/football/bundesligafootball/rss"),
    ],
    "serie_a": [
        ("guardian", "https://www.theguardian.com/football/serieafootball/rss"),
    ],
    "ligue_1": [
        ("guardian", "https://www.theguardian.com/football/ligue1football/rss"),
    ],
    "champions_league": [
        ("bbc", "https://feeds.bbci.co.uk/sport/football/champions-league/rss.xml"),
        ("guardian", "https://www.theguardian.com/football/championsleague/rss"),
    ],
}

_client: httpx.AsyncClient | None = None
_client_lock = asyncio.Lock()
_cache_lock = asyncio.Lock()
_rss_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}

# Competition/league name terms — matched against title AND description, because a
# preview often names the competition only in the body (e.g. a World Cup match
# preview titled "England vs Ghana"). Kept narrow: "uefa" was dropped from the UCL
# list (it pulled in Europa League, Nations League, Euro, and women's CL).
LEAGUE_NAME_KEYWORDS = {
    "premier_league": ["premier league", "epl"],
    "la_liga": ["la liga"],
    "bundesliga": ["bundesliga"],
    "serie_a": ["serie a"],
    "ligue_1": ["ligue 1"],
    "champions_league": ["champions league", "ucl"],
    # "concacaf"/"qualifier"/"national team" were too broad (Gold Cup, friendlies,
    # other qualifiers leaked in), so the WC list is just the competition itself.
    "world_cup": ["world cup", "fifa wc"],
}
# Club terms — matched against the TITLE only. A club in the title is what the
# article is about; a club mentioned only in the body is usually incidental (a
# World Cup story noting a player's club, a cross-league transfer roundup).
LEAGUE_CLUB_KEYWORDS = {
    "premier_league": [
        "liverpool",
        "arsenal",
        "manchester",
        "chelsea",
        "tottenham",
        "newcastle",
        "aston villa",
        "west ham",
    ],
    "la_liga": [
        "real madrid",
        "barcelona",
        "atletico",
        "atleti",
        "sevilla",
        "villarreal",
        "real sociedad",
    ],
    "bundesliga": ["bayern", "dortmund", "leverkusen", "leipzig", "frankfurt", "stuttgart"],
    "serie_a": ["juventus", "inter milan", "ac milan", "napoli", "roma", "lazio", "atalanta"],
    "ligue_1": ["psg", "paris saint", "marseille", "monaco", "lyon", "lille"],
}
# Negative pass for the league/competition tabs only (this is a men's-football app):
# drop women's coverage (women's CL was matching "champions league" in the body) and
# generic cross-league roundups that name a league only in passing. Not applied to the
# transfer-news view, where those roundups belong.
_COMPETITION_EXCLUDE = (
    "women",
    "wsl",
    "top five leagues",
    "top six leagues",
    "top 5 leagues",
    "top 6 leagues",
)


# Feeds stamp local time with a fixed label (Sky "BST", ESPN "EST" even in summer), so
# resolve the label to its region and let tzdata apply daylight saving.
_ZONE_REGIONS = {
    "BST": ZoneInfo("Europe/London"),
    "EST": ZoneInfo("America/New_York"),
    "EDT": ZoneInfo("America/New_York"),
    "CET": ZoneInfo("Europe/Paris"),
    "CEST": ZoneInfo("Europe/Paris"),
}


def _parse_date(date_str: str) -> str:
    """UTC ISO 8601 ("" if unparseable): sorts as text, and browsers can't misread it as local."""
    s = (date_str or "").strip()
    if not s:
        return ""
    try:
        dt = parsedate_to_datetime(s)
    except (TypeError, ValueError, IndexError):
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return ""
    region = _ZONE_REGIONS.get(s.split()[-1])
    if region or dt.tzinfo is None:
        dt = dt.replace(tzinfo=region or UTC)
    return dt.astimezone(UTC).isoformat()


async def _fetch_rss(url: str) -> list[dict]:
    cached = await _get_cached_rss(url)
    if cached is not None:
        return cached

    client = await _get_client()
    response = await client.get(url)
    response.raise_for_status()

    items = _parse_rss_items(response.content)
    await _set_cached_rss(url, items)
    return items


def _html_to_text(markup: str) -> str:
    # Tags become spaces, not "", so "<p>kick-off</p><p>Live</p>" doesn't read "kick-offLive".
    text = html.unescape(re.sub(r"<[^>]+>", " ", markup))
    return re.sub(r"\s+", " ", text).strip()


def _parse_rss_items(content: bytes) -> list[dict[str, Any]]:
    root = ET.fromstring(content)
    items = []
    for item in root.findall(".//item"):
        title = item.find("title")
        desc = item.find("description")
        link = item.find("link")
        pub = item.find("pubDate")
        items.append(
            {
                "title": (title.text or "") if title is not None else "",
                "description": _html_to_text(desc.text or "") if desc is not None else "",
                "link": (link.text or "") if link is not None else "",
                "published": _parse_date(pub.text) if pub is not None and pub.text else "",
            }
        )
    return items


async def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is not None:
        return _client

    async with _client_lock:
        if _client is None:
            _client = httpx.AsyncClient(
                timeout=httpx.Timeout(15.0, connect=5.0),
                limits=httpx.Limits(max_connections=40, max_keepalive_connections=10),
                headers={"User-Agent": "MatchdayHuddle/1.0"},
            )
    return _client


async def close_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def _get_cached_rss(url: str) -> list[dict[str, Any]] | None:
    now = time.monotonic()
    async with _cache_lock:
        item = _rss_cache.get(url)
        if item is None:
            return None
        expires_at, payload = item
        if expires_at <= now:
            _rss_cache.pop(url, None)
            return None
        return payload


async def _set_cached_rss(url: str, payload: list[dict[str, Any]]) -> None:
    now = time.monotonic()
    async with _cache_lock:
        _rss_cache[url] = (now + _RSS_CACHE_TTL_SECONDS, payload)
        if len(_rss_cache) > _RSS_CACHE_MAX_ENTRIES:
            oldest_key = min(_rss_cache.items(), key=lambda kv: kv[1][0])[0]
            _rss_cache.pop(oldest_key, None)


class NewsUnavailableError(RuntimeError):
    """Every news feed asked for failed, which is not the same as having no news."""


async def _fetch_feed_set(
    feeds: list[tuple[str, str]],
) -> tuple[list[dict[str, Any]], list[str]]:
    """The feeds' articles, and the sources with a feed that couldn't be read."""
    results = await asyncio.gather(*(_fetch_rss(url) for _, url in feeds), return_exceptions=True)

    articles: list[dict[str, Any]] = []
    seen_links: set[str] = set()
    failed_sources: set[str] = set()
    for (name, _), result in zip(feeds, results):
        if isinstance(result, BaseException):
            logger.warning("Failed to fetch %s: %s", name, result)
            failed_sources.add(name)
            continue
        for item in result:
            link = item.get("link", "")
            if link and link in seen_links:
                continue
            seen_links.add(link)
            articles.append({**item, "source": name})
    if all(isinstance(result, BaseException) for result in results):
        raise NewsUnavailableError("No news feed could be read.")
    return articles, sorted(failed_sources)


# Title-only whole words: substrings ("fee" in "feels") and descriptions let non-transfers in.
_TRANSFER_TITLE = re.compile(
    r"\b(?:transfers?|signs?\b(?![\s-]+up)|signed|signings?|joins?|loan(?:ed|s)?|fee|contract"
    r"|deals|deadline day|completes? (?:a )?move|agrees? terms|free agent|rumou?rs?|gossip"
    r"|swoop|release clause)\b",
    re.IGNORECASE,
)

_REPORT_KEYWORDS = (
    "match report",
    "player ratings",
    "beats",
    "defeats",
    "draws",
    "wins",
    "victory",
    "result",
)
_SCORE_PATTERN = re.compile(r"\b\d+-\d+\b")


def _haystack(article: dict[str, Any]) -> str:
    return (article["title"] + article["description"]).lower()


def _league_key(competition: str) -> str:
    return competition.lower().replace(" ", "_")


def _filter_articles(
    articles: list[dict[str, Any]],
    *,
    competition: str | None = None,
    team: str | None = None,
    search_term: str | None = None,
    keywords: tuple[str, ...] | None = None,
    score_in_title: bool = False,
) -> list[dict[str, Any]]:
    """Apply the shared news filter pipeline.

    Predicates are AND-combined. Any None/empty predicate is skipped.
    """
    if competition:
        key = _league_key(competition)
        name_kw = LEAGUE_NAME_KEYWORDS.get(key, [competition.lower()])
        club_kw = LEAGUE_CLUB_KEYWORDS.get(key, [])
        articles = [
            a
            for a in articles
            if (
                any(kw in _haystack(a) for kw in name_kw)
                or any(kw in a["title"].lower() for kw in club_kw)
            )
            and not any(neg in _haystack(a) for neg in _COMPETITION_EXCLUDE)
        ]

    if keywords:
        articles = [
            a
            for a in articles
            if any(kw in _haystack(a) for kw in keywords)
            or (score_in_title and _SCORE_PATTERN.search(a["title"]))
        ]

    if team:
        team_lower = team.lower()
        articles = [a for a in articles if team_lower in _haystack(a)]

    if search_term:
        term_lower = search_term.lower()
        articles = [a for a in articles if term_lower in _haystack(a)]

    return articles


# Section feeds keep stories for months; anything older than this isn't news.
_MAX_AGE = timedelta(days=30)


def _finalize(
    articles: list[dict[str, Any]], failed_sources: list[str], limit: int
) -> dict[str, Any]:
    cutoff = (datetime.now(UTC) - _MAX_AGE).isoformat()
    articles = [a for a in articles if not a.get("published") or a["published"] >= cutoff]
    articles.sort(key=lambda a: a.get("published", ""), reverse=True)
    return {
        "articles": articles[:limit],
        "count": min(len(articles), limit),
        "failed_sources": failed_sources,
    }


async def get_news(
    source: str | None = None,
    competition: str | None = None,
    search_term: str | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    """Get latest soccer news."""
    limit = max(1, min(int(limit), 50))
    if source and source not in RSS_FEEDS:
        raise ValueError(f"Unknown source: {source}")
    feeds = [(source, RSS_FEEDS[source])] if source else list(RSS_FEEDS.items())
    if competition:
        sections = LEAGUE_FEEDS.get(_league_key(competition), [])
        feeds += [f for f in sections if not source or f[0] == source]
    articles, failed_sources = await _fetch_feed_set(feeds)
    return _finalize(
        _filter_articles(articles, competition=competition, search_term=search_term),
        failed_sources,
        limit,
    )


async def get_transfer_news(team: str | None = None, limit: int = 10) -> dict[str, Any]:
    """Get transfer news and rumors."""
    limit = max(1, min(int(limit), 50))
    articles, failed_sources = await _fetch_feed_set(list(RSS_FEEDS.items()))
    articles = [a for a in articles if _TRANSFER_TITLE.search(a["title"])]
    return _finalize(_filter_articles(articles, team=team), failed_sources, limit)


async def get_match_reports(
    team: str | None = None, competition: str | None = None, limit: int = 5
) -> dict[str, Any]:
    """Get match reports and post-match analysis."""
    limit = max(1, min(int(limit), 50))
    articles, failed_sources = await _fetch_feed_set(list(RSS_FEEDS.items()))
    return _finalize(
        _filter_articles(
            articles,
            competition=competition,
            team=team,
            keywords=_REPORT_KEYWORDS,
            score_in_title=True,
        ),
        failed_sources,
        limit,
    )
