"""Football Data API.

Provides soccer statistics from Football-Data.org API.
Covers: Champions League, Premier League, La Liga, Bundesliga, Serie A, Ligue 1, World Cup.
"""

import asyncio
import logging
import os
import time
import unicodedata
from collections import Counter
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

logger = logging.getLogger(__name__)

FOOTBALL_DATA_BASE_URL = "https://api.football-data.org/v4"
_DEFAULT_CACHE_TTL_SECONDS = int(os.getenv("FOOTBALL_API_CACHE_TTL_SECONDS", "45"))
_CACHE_MAX_ENTRIES = int(os.getenv("FOOTBALL_API_CACHE_MAX_ENTRIES", "512"))

# Per-category TTLs (seconds). Stable data doesn't need to refresh every 45s.
_TTL_STANDINGS = int(os.getenv("FOOTBALL_TTL_STANDINGS", "300"))  # 5 min
_TTL_FINISHED = int(os.getenv("FOOTBALL_TTL_FINISHED", "600"))  # 10 min
_TTL_SCORERS = int(os.getenv("FOOTBALL_TTL_SCORERS", "600"))  # 10 min
_TTL_LIVE = int(os.getenv("FOOTBALL_TTL_LIVE", "45"))  # 45 s — freshness matters
_TTL_PROFILE = int(os.getenv("FOOTBALL_TTL_PROFILE", "21600"))  # 6 h: squads, player bios

# With no match on, nothing changes until the next kickoff, so data may be kept this long.
_TTL_QUIET_MATCHES = 1800  # 30 min: kickoffs still get rescheduled
_TTL_QUIET_TABLES = 21600  # 6 h
# From kickoff until the result, table and scorers have settled.
_MATCH_WINDOW_SECONDS = 4 * 3600

# How long after expiry a cached response may still stand in for a failed request.
MAX_STALE_SECONDS = 24 * 3600
# How long saved scores may still be shown as in play.
MAX_STALE_LIVE_SECONDS = 300
# After an outage or rate limit, requests with a fallback skip the provider this long: no waiting on
# timeouts, and the scarce request quota goes to live data.
_COOLDOWN_SECONDS = 30

COMPETITIONS = {
    "premier_league": "PL",
    "pl": "PL",
    "la_liga": "PD",
    "laliga": "PD",
    "bundesliga": "BL1",
    "serie_a": "SA",
    "seriea": "SA",
    "ligue_1": "FL1",
    "ligue1": "FL1",
    "champions_league": "CL",
    "ucl": "CL",
    "world_cup": "WC",
    "euro": "EC",
}

_client: httpx.AsyncClient | None = None
_client_lock = asyncio.Lock()
_cache_lock = asyncio.Lock()
_response_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_cooldown_until = 0.0

# Singleflight: one upstream request per cache key, waiters share the result.
_inflight_lock = asyncio.Lock()
_inflight: dict[str, asyncio.Task] = {}


class FootballAPIError(Exception):
    """Upstream football API failure with mapped status code."""

    def __init__(self, status_code: int, message: str):
        self.status_code = status_code
        self.message = message
        super().__init__(message)


def _get_api_key() -> str:
    key = os.getenv("FOOTBALL_DATA_API_KEY")
    if not key:
        raise RuntimeError("FOOTBALL_DATA_API_KEY not set")
    return key


def _normalize_competition(competition: str) -> str:
    code = COMPETITIONS.get(competition.lower().replace(" ", "_").replace("-", "_"))
    if not code and competition in COMPETITIONS.values():
        code = competition
    if not code:
        raise ValueError(f"Unknown competition: {competition}")
    return code


async def _api_request(
    endpoint: str,
    params: dict | None = None,
    ttl: int | Callable[[dict], int] | None = None,
    *,
    is_stale_ok: bool = False,
) -> dict:
    """GET from Football-Data, cached for `ttl` seconds (or `ttl(response)`).

    `is_stale_ok` serves the last good response, marked `"stale": True`, when the provider
    fails. Leave it off for live scores.
    """
    cache_key = _make_cache_key(endpoint, params)

    # Fast path: cache hit (no lock needed for reads).
    cached = await _get_cached_response(cache_key)
    if cached is not None:
        return cached

    stale = _get_stale_response(cache_key) if is_stale_ok else None
    if stale is not None and is_cooling_down():
        return stale

    # Singleflight: one upstream call per key; concurrent callers share its task.
    async with _inflight_lock:
        # Re-check cache under the lock — another coroutine may have just
        # populated it between our first check and acquiring this lock.
        cached = await _get_cached_response(cache_key)
        if cached is not None:
            return cached
        task = _inflight.get(cache_key)
        if task is None:
            task = asyncio.create_task(_fetch(endpoint, params, ttl, cache_key))
            # Mark a failure as seen even if every caller has gone, so asyncio doesn't log it.
            task.add_done_callback(lambda t: t.cancelled() or t.exception())
            _inflight[cache_key] = task

    # Shielded: a caller that is cancelled (e.g. a client disconnects) must not cancel
    # the fetch the other callers are waiting on.
    try:
        return await asyncio.shield(task)
    except FootballAPIError as exc:
        if stale is None or exc.status_code == 404:
            raise
        logger.warning("Serving stale %s: %r", cache_key, exc)
        return stale


def is_cooling_down() -> bool:
    return time.monotonic() < _cooldown_until


def _start_cooldown() -> None:
    global _cooldown_until
    _cooldown_until = time.monotonic() + _COOLDOWN_SECONDS


async def _fetch(
    endpoint: str, params: dict | None, ttl: int | Callable[[dict], int] | None, cache_key: str
) -> dict:
    try:
        client = await _get_client()
        try:
            response = await client.get(endpoint, params=params)
        except httpx.HTTPError as exc:
            _start_cooldown()
            logger.warning("Football API unreachable for %s: %r", cache_key, exc)
            raise FootballAPIError(status_code=502, message="Football API could not be reached.")
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            status_code = exc.response.status_code
            # Other 4xx reject this one request (a bad id, a season outside our plan).
            if status_code == 429 or status_code >= 500:
                _start_cooldown()
            if status_code == 429:
                raise FootballAPIError(
                    status_code=429,
                    message="Football API rate limit reached. Please retry shortly.",
                )
            if status_code in (401, 403):
                raise FootballAPIError(
                    status_code=503,
                    message="Football API authentication failed. Check API key configuration.",
                )
            if status_code == 404:
                raise FootballAPIError(
                    status_code=404, message="Requested football data not found."
                )
            raise FootballAPIError(
                status_code=502, message=f"Football API upstream error ({status_code})."
            )
        try:
            payload = response.json()
        except ValueError:
            raise FootballAPIError(
                status_code=502, message="Football API sent an unreadable response."
            )
        await _set_cached_response(cache_key, payload, ttl=ttl(payload) if callable(ttl) else ttl)
        return payload
    finally:
        async with _inflight_lock:
            _inflight.pop(cache_key, None)


async def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is not None:
        return _client

    async with _client_lock:
        if _client is None:
            _client = httpx.AsyncClient(
                base_url=FOOTBALL_DATA_BASE_URL,
                timeout=httpx.Timeout(20.0, connect=5.0),
                limits=httpx.Limits(max_connections=80, max_keepalive_connections=20),
                headers={"X-Auth-Token": _get_api_key()},
            )
    return _client


async def close_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _make_cache_key(endpoint: str, params: dict | None) -> str:
    if not params:
        return endpoint
    normalized = "&".join(f"{k}={v}" for k, v in sorted(params.items()))
    return f"{endpoint}?{normalized}"


async def _get_cached_response(cache_key: str) -> dict[str, Any] | None:
    now = time.monotonic()
    async with _cache_lock:
        item = _response_cache.get(cache_key)
        if item is None:
            return None
        expires_at, payload = item
        return payload if expires_at > now else None


def _get_stale_response(cache_key: str) -> dict[str, Any] | None:
    item = _response_cache.get(cache_key)
    if item is None or item[0] + MAX_STALE_SECONDS <= time.monotonic():
        return None
    return {**item[1], "stale": True}


async def _set_cached_response(
    cache_key: str, payload: dict[str, Any], ttl: int | None = None
) -> None:
    now = time.monotonic()
    effective_ttl = ttl if ttl is not None else _DEFAULT_CACHE_TTL_SECONDS
    async with _cache_lock:
        # Re-insert at the end, so the first key is always the least recently fetched.
        # Evicting by expiry instead would drop live scores (short TTL) before old profiles.
        _response_cache.pop(cache_key, None)
        _response_cache[cache_key] = (now + effective_ttl, payload)
        if len(_response_cache) > _CACHE_MAX_ENTRIES:
            _response_cache.pop(next(iter(_response_cache)))


_STATUS_GROUPS = {
    "SCHEDULED": {"SCHEDULED", "TIMED"},
    "LIVE": {"IN_PLAY", "PAUSED", "EXTRA_TIME", "PENALTY_SHOOTOUT"},
}


_UNDECIDED_STATUSES = _STATUS_GROUPS["SCHEDULED"] | _STATUS_GROUPS["LIVE"] | {"SUSPENDED"}


def _is_match_on(matches: list[dict[str, Any]]) -> bool:
    """Whether a match is being played, or ended too recently for its result to be settled."""
    now = datetime.now(UTC)
    for match in matches:
        if not match.get("utcDate"):
            continue
        since_kickoff = (now - datetime.fromisoformat(match["utcDate"])).total_seconds()
        if since_kickoff >= 0 and (
            since_kickoff < _MATCH_WINDOW_SECONDS or match.get("status") in _UNDECIDED_STATUSES
        ):
            return True
    return False


def _ttl_around_matches(matches: list[dict[str, Any]], busy_ttl: int, quiet_ttl: int) -> int:
    """`busy_ttl` while a match is on or settling, else `quiet_ttl` but not past the next kickoff."""
    if _is_match_on(matches):
        return busy_ttl
    now = datetime.now(UTC)
    kickoffs = [datetime.fromisoformat(m["utcDate"]) for m in matches if m.get("utcDate")]
    untils = [int((k - now).total_seconds()) for k in kickoffs if k > now]
    return max(min([quiet_ttl, *untils]), busy_ttl)


async def _get_season_matches(code: str, *, is_live: bool = True) -> dict[str, Any]:
    """A competition's whole season. Live scores and new results come from the one request that
    every league shares, so a busy match day doesn't cost a request per league.

    `is_live=False` accepts an old copy, marked `"stale": True`: fine for upcoming matches only.
    """
    is_shared = code in _LEAGUE_IDS
    path = f"/competitions/{code}/matches"
    season = await _api_request(
        path,
        ttl=_TTL_QUIET_MATCHES
        if is_shared
        else lambda data: _ttl_around_matches(
            data.get("matches", []), _TTL_LIVE, _TTL_QUIET_MATCHES
        ),
        is_stale_ok=is_shared or not is_live,
    )
    matches = season.get("matches", [])
    if not is_live or not is_shared or not (season.get("stale") or _is_match_on(matches)):
        return season
    # These reach further back than a saved season can be old, so together they are up to date.
    try:
        recent = {m["id"]: m for m in (await _get_recent_matches()).get("matches", [])}
    except FootballAPIError:
        expires_at = _response_cache.get(path, (0.0,))[0]
        if expires_at - time.monotonic() > _TTL_QUIET_MATCHES - _TTL_LIVE:
            return season  # just fetched, so its own scores are live
        raise
    return {
        **season,
        "stale": False,
        # A match that should be on but isn't in the shared request was moved to another date.
        "matches": [
            recent.get(m["id"], m) for m in matches if m["id"] in recent or not _is_match_on([m])
        ],
    }


def _recent_matches_params() -> dict[str, str]:
    today = datetime.now(UTC).date()
    return {
        "competitions": ",".join(_LEAGUE_IDS),
        # The provider allows 10 days and leaves out `dateTo` itself. "Yesterday" in the
        # Americas starts two UTC days back.
        "dateFrom": str(today - timedelta(days=2)),
        "dateTo": str(today + timedelta(days=8)),
    }


async def has_fresh_scores() -> bool:
    key = _make_cache_key("/matches", _recent_matches_params())
    return await _get_cached_response(key) is not None


async def _get_recent_matches(*, is_stale_ok: bool = False) -> dict[str, Any]:
    """Every league's matches from two days ago to a week ahead, in one request."""
    params = _recent_matches_params()
    data = await _api_request(
        "/matches",
        params,
        ttl=lambda data: _ttl_around_matches(
            data.get("matches", []), _TTL_LIVE, _TTL_QUIET_MATCHES
        ),
        is_stale_ok=is_stale_ok,
    )
    expired_at = _response_cache.get(_make_cache_key("/matches", params), (0.0,))[0]
    if not data.get("stale") or time.monotonic() - expired_at <= MAX_STALE_LIVE_SECONDS:
        return data
    # Keep the match but not its old score: dropping it would read as "no matches today".
    return {
        **data,
        "matches": [
            {**m, "status": "TIMED", "score": {}} if m["status"] in _STATUS_GROUPS["LIVE"] else m
            for m in data["matches"]
        ],
    }


def _table_ttl(code: str, busy_ttl: int) -> int:
    """How long to keep a table or scorer list, judged by the last fixture list we saw."""
    saved = _get_stale_response(f"/competitions/{code}/matches")
    if saved is None:
        return busy_ttl
    return _ttl_around_matches(saved.get("matches", []), busy_ttl, _TTL_QUIET_TABLES)


_CREST_BASE_URL = "https://crests.football-data.org/"


def _crest(team: dict[str, Any]) -> str | None:
    """The badge address. The website loads badges only from the provider's own host, but a club
    can link elsewhere (Le Mans: Wikipedia), so use the provider's copy, stored by club id."""
    crest = team.get("crest")
    if not crest or crest.startswith(_CREST_BASE_URL):
        return crest
    return f"{_CREST_BASE_URL}{team['id']}.png"


def _match_score(score: dict[str, Any]) -> dict[str, int | None]:
    """Goals scored in play. Football-Data folds shootout kicks into fullTime."""
    full = score.get("fullTime") or {"home": None, "away": None}
    if score.get("duration") != "PENALTY_SHOOTOUT":
        return full
    pens = score.get("penalties") or {}
    return {
        side: None if full.get(side) is None else full[side] - (pens.get(side) or 0)
        for side in ("home", "away")
    }


def _league_phase_table(matches: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The Champions League table in the provider's format, worked out from its results.

    Ties follow UEFA's order: goal difference, goals, away goals, wins, away wins.
    """
    rows: dict[int, dict[str, Any]] = {}
    away_goals: Counter[int] = Counter()
    away_wins: Counter[int] = Counter()
    for match in matches:
        if match.get("stage") != "LEAGUE_STAGE":
            continue
        goals = _match_score(match.get("score") or {})
        is_finished = match.get("status") in ("FINISHED", "AWARDED")
        for side, other in (("home", "away"), ("away", "home")):
            team = match.get(f"{side}Team") or {}
            if not team.get("id"):
                continue
            row = rows.setdefault(
                team["id"],
                {
                    "team": team,
                    **dict.fromkeys(("playedGames", "won", "draw", "lost", "points"), 0),
                    **dict.fromkeys(("goalsFor", "goalsAgainst", "goalDifference"), 0),
                },
            )
            scored, conceded = goals.get(side), goals.get(other)
            if not is_finished or scored is None or conceded is None:
                continue
            row["playedGames"] += 1
            row["goalsFor"] += scored
            row["goalsAgainst"] += conceded
            row["goalDifference"] += scored - conceded
            result = "won" if scored > conceded else "lost" if scored < conceded else "draw"
            row[result] += 1
            row["points"] += {"won": 3, "draw": 1, "lost": 0}[result]
            if side == "away":
                away_goals[team["id"]] += scored
                away_wins[team["id"]] += result == "won"

    def rank(row: dict[str, Any]) -> tuple:
        team_id = row["team"]["id"]
        best_first = (
            row["points"],
            row["goalDifference"],
            row["goalsFor"],
            away_goals[team_id],
            row["won"],
            away_wins[team_id],
        )
        return (*(-n for n in best_first), row["team"].get("name") or "")

    table = sorted(rows.values(), key=rank)
    return [{**row, "position": i} for i, row in enumerate(table, start=1)]


_empty_tables: set[str] = set()


def _has_table(data: dict[str, Any]) -> bool:
    return any(t.get("table") for t in data.get("standings", []))


async def _last_good_table(code: str, data: dict[str, Any], season: int | None) -> dict[str, Any]:
    """`data`, or the last table that had rows, marked stale, if the provider sent an empty one."""
    key = f"last-table/{code}"
    if _has_table(data):
        if not season:
            _empty_tables.discard(code)
            if not data.get("stale"):
                await _set_cached_response(key, data, ttl=0)
        return data
    if not season and code not in _empty_tables:
        _empty_tables.add(code)
        # An error, so that Sentry reports it: the request itself succeeded.
        logger.error("Football API sent an empty table for %s", code)
    saved = _get_stale_response(key)
    if saved is None or (season and not saved["season"]["startDate"].startswith(str(season))):
        return data
    # Back to the end of the eviction order, or a busy day would drop it mid-outage.
    _response_cache[key] = _response_cache.pop(key)
    return saved


async def get_standings(
    competition: str, season: int | None = None, *, is_stale_ok: bool = False
) -> dict[str, Any]:
    """Get league standings."""
    code = _normalize_competition(competition)
    params = {"season": season} if season else {}
    sent = await _api_request(
        f"/competitions/{code}/standings",
        params,
        # Ask again soon after an empty table, however quiet the week.
        ttl=lambda d: _table_ttl(code, _TTL_STANDINGS) if _has_table(d) else _TTL_STANDINGS,
        is_stale_ok=is_stale_ok,
    )
    data = await _last_good_table(code, sent, season)
    if code == "CL" and not _has_table(sent):
        current = await _get_season_matches(code)
        table = _league_phase_table(
            [
                m
                for m in current.get("matches", [])
                if not season or m["season"]["startDate"].startswith(str(season))
            ]
        )
        if table:
            data = {
                **sent,
                "stale": current.get("stale", False),
                "standings": [{"type": "TOTAL", "table": table}],
            }

    standings = []
    for group in data.get("standings", []):
        if group.get("type") == "TOTAL":
            for entry in group.get("table", []):
                standings.append(
                    {
                        "group": group.get("group"),  # e.g. "GROUP A"; None for league tables
                        "position": entry.get("position"),
                        "team": entry.get("team", {}).get("name"),
                        "team_id": entry.get("team", {}).get("id"),
                        "team_short_name": entry.get("team", {}).get("shortName"),
                        "team_tla": entry.get("team", {}).get("tla"),  # FIFA 3-letter code
                        "team_crest": _crest(entry.get("team", {})),
                        "played": entry.get("playedGames"),
                        "won": entry.get("won"),
                        "drawn": entry.get("draw"),
                        "lost": entry.get("lost"),
                        "goals_for": entry.get("goalsFor"),
                        "goals_against": entry.get("goalsAgainst"),
                        "goal_difference": entry.get("goalDifference"),
                        "points": entry.get("points"),
                        "form": entry.get("form"),
                    }
                )

    return {
        "stale": data.get("stale", False),
        "competition": data.get("competition", {}).get("name"),
        "season": data.get("season", {}).get("startDate", "")[:4],
        "standings": standings,
    }


async def get_fixtures(
    competition: str, matchday: int | None = None, status: str | None = None, limit: int = 10
) -> dict[str, Any]:
    """Get fixtures for a competition: soonest first if SCHEDULED, otherwise latest first."""
    code = _normalize_competition(competition)
    limit = max(1, min(int(limit), 50))
    status = status.upper() if status else None
    is_upcoming = status == "SCHEDULED"

    # Same request as the dashboard, filtered here, so both share one cached copy. An old copy
    # is only safe for upcoming matches: it can miss a result.
    data = await _get_season_matches(code, is_live=not is_upcoming)

    all_matches = data.get("matches", [])
    if matchday:
        all_matches = [m for m in all_matches if m.get("matchday") == matchday]
    if status:
        statuses = _STATUS_GROUPS.get(status, {status})
        all_matches = [m for m in all_matches if m.get("status") in statuses]
    if is_upcoming:
        all_matches = [m for m in all_matches if not is_kickoff_past(m["status"], m.get("utcDate"))]
    all_matches = sorted(all_matches, key=lambda m: m.get("utcDate", ""), reverse=not is_upcoming)

    fixtures = []
    for match in all_matches[:limit]:
        fixtures.append(
            {
                "id": match.get("id"),
                "matchday": match.get("matchday"),
                "stage": match.get("stage"),  # e.g., "LAST_16", "QUARTER_FINALS"
                "date": match.get("utcDate"),
                "status": match.get("status"),
                "winner": match.get("score", {}).get("winner"),  # HOME_TEAM | AWAY_TEAM | DRAW
                "home_team": match.get("homeTeam", {}).get("name"),
                "home_team_id": match.get("homeTeam", {}).get("id"),
                "home_team_tla": match.get("homeTeam", {}).get("tla"),
                "home_team_crest": _crest(match.get("homeTeam", {})),
                "away_team": match.get("awayTeam", {}).get("name"),
                "away_team_id": match.get("awayTeam", {}).get("id"),
                "away_team_tla": match.get("awayTeam", {}).get("tla"),
                "away_team_crest": _crest(match.get("awayTeam", {})),
                "home_score": _match_score(match.get("score", {}))["home"],
                "away_score": _match_score(match.get("score", {}))["away"],
                "home_extra_time": match.get("score", {}).get("extraTime", {}).get("home"),
                "away_extra_time": match.get("score", {}).get("extraTime", {}).get("away"),
                "home_penalties": match.get("score", {}).get("penalties", {}).get("home"),
                "away_penalties": match.get("score", {}).get("penalties", {}).get("away"),
            }
        )

    return {
        "stale": data.get("stale", False),
        "competition": data.get("competition", {}).get("name"),
        "fixtures": fixtures,
    }


def _fixture(match: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": match.get("id"),
        "matchday": match.get("matchday"),
        "stage": match.get("stage"),
        "date": match.get("utcDate"),
        "status": match.get("status"),
        "winner": match.get("score", {}).get("winner"),
        "home_team": match.get("homeTeam", {}).get("name"),
        "home_team_id": match.get("homeTeam", {}).get("id"),
        "home_team_crest": _crest(match.get("homeTeam", {})),
        "away_team": match.get("awayTeam", {}).get("name"),
        "away_team_id": match.get("awayTeam", {}).get("id"),
        "away_team_crest": _crest(match.get("awayTeam", {})),
        "home_score": _match_score(match.get("score", {}))["home"],
        "away_score": _match_score(match.get("score", {}))["away"],
        "home_extra_time": match.get("score", {}).get("extraTime", {}).get("home"),
        "away_extra_time": match.get("score", {}).get("extraTime", {}).get("away"),
        "home_penalties": match.get("score", {}).get("penalties", {}).get("home"),
        "away_penalties": match.get("score", {}).get("penalties", {}).get("away"),
    }


async def get_dashboard_fixtures(
    competition: str, limit_recent: int = 10, limit_upcoming: int = 15, limit_live: int = 20
) -> dict[str, Any]:
    """Get one competition match feed and split it into dashboard buckets.

    This reduces dashboard upstream pressure by replacing three separate
    `/matches` calls (finished/live/scheduled) with one cached request.
    """
    code = _normalize_competition(competition)
    data = await _get_season_matches(code)

    all_matches = data.get("matches", [])

    recent_matches = sorted(
        [m for m in all_matches if m.get("status") == "FINISHED"],
        key=lambda m: m.get("utcDate", ""),
        reverse=True,
    )[: max(1, min(int(limit_recent), 50))]

    upcoming_matches = sorted(
        [m for m in all_matches if m.get("status") in _STATUS_GROUPS["SCHEDULED"]],
        key=lambda m: m.get("utcDate", ""),
    )[: max(1, min(int(limit_upcoming), 50))]

    live_matches = sorted(
        [m for m in all_matches if m.get("status") in _STATUS_GROUPS["LIVE"]],
        key=lambda m: m.get("utcDate", ""),
    )[: max(1, min(int(limit_live), 50))]

    return {
        "competition": data.get("competition", {}).get("name"),
        "recent_fixtures": [_fixture(match) for match in recent_matches],
        "upcoming_fixtures": [_fixture(match) for match in upcoming_matches],
        "live_fixtures": [_fixture(match) for match in live_matches],
    }


async def _scorer_list(competition: str, season: int | None = None) -> dict[str, Any]:
    # Always fetch the full list so every caller (dashboard, chat, player stats) shares one
    # cached request per competition.
    code = _normalize_competition(competition)
    params: dict[str, Any] = {"limit": 100}
    if season:
        params["season"] = season
    data = await _api_request(
        f"/competitions/{code}/scorers",
        params,
        ttl=_table_ttl(code, _TTL_SCORERS),
        is_stale_ok=True,
    )
    return {
        "stale": data.get("stale", False),
        "competition": data.get("competition", {}).get("name"),
        "season": data.get("season", {}).get("startDate", "")[:4],
        "scorers": [
            {
                "player_id": s.get("player", {}).get("id"),
                "player_name": s.get("player", {}).get("name"),
                "team": s.get("team", {}).get("name"),
                "team_id": s.get("team", {}).get("id"),
                "goals": s.get("goals"),
                "assists": s.get("assists"),
                "played_matches": s.get("playedMatches"),
            }
            for s in data.get("scorers", [])
        ],
    }


async def get_top_scorers(
    competition: str, season: int | None = None, limit: int = 10
) -> dict[str, Any]:
    """Get top scorers for a competition."""
    data = await _scorer_list(competition, season)
    return {**data, "scorers": data["scorers"][: max(1, min(int(limit), 50))]}


SEASON_STATS_COMPETITIONS = (
    "premier_league",
    "la_liga",
    "bundesliga",
    "serie_a",
    "ligue_1",
    "champions_league",
)


_LEAGUE_IDS = {COMPETITIONS[league]: league for league in SEASON_STATS_COMPETITIONS}


async def get_all_matches() -> dict[str, Any]:
    """Every league's matches from two days ago to a week ahead."""
    data = await _get_recent_matches(is_stale_ok=True)
    return {
        "matches": [
            {**_fixture(m), "league": _LEAGUE_IDS[m["competition"]["code"]]}
            for m in data["matches"]
        ],
        "stale": data.get("stale", False),
    }


async def get_player_season_stats(player_id: int) -> tuple[list[dict[str, Any]], bool]:
    """Per-competition goals/assists from the scorer lists (per-player stats are paid-only).

    Also says whether a list failed to load, so some stats may be missing.
    """
    lists = await asyncio.gather(
        *(_scorer_list(c) for c in SEASON_STATS_COMPETITIONS), return_exceptions=True
    )
    stats = []
    for result in lists:
        if isinstance(result, BaseException):
            logger.warning("Skipping scorer list for player stats: %s", result)
            continue
        for row in result["scorers"]:
            if row["player_id"] == player_id:
                stats.append(
                    {"competition": result["competition"], "stale": result["stale"], **row}
                )
    return stats, any(isinstance(r, BaseException) for r in lists)


# Characters that NFKD doesn't turn into plain ones.
_PLAIN_LETTERS = str.maketrans(
    {"ø": "o", "Ø": "O", "ł": "l", "Ł": "L", "đ": "d", "Đ": "D", "ß": "ss", "ı": "i", "’": "'"}
)


def fold(text: str) -> str:
    """Lower case, without accents, so "Ødegaard" and "odegaard" match."""
    text = text.translate(_PLAIN_LETTERS)
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()


# Names change rarely, so search filters a 30-minute index instead of refetching
# 12 lists per query (Football-Data's free tier allows ~10 requests/minute). Each
# source keeps its last good rows, so a rate-limited rebuild never drops a league.
_SEARCH_TTL = 1800
_SEARCH_RETRY_TTL = 60
_search_lock = asyncio.Lock()
_search_expires = {"teams": 0.0, "players": 0.0}
_search_sources: dict[str, dict[str, list[dict[str, Any]]]] = {"teams": {}, "players": {}}


# English names the site shows that the provider's own names don't contain.
_ENGLISH_NAMES = {
    5: "Bayern Munich",
    77: "Athletic Bilbao",
    529: "Rennes",
    930: "Slavia Prague",
}


class SearchUnavailableError(Exception):
    pass


def _is_failed_or_stale(result: Any) -> bool:
    return isinstance(result, BaseException) or result.get("stale", False)


async def _team_rows(competition: str) -> dict[str, Any]:
    data = await get_standings(competition, is_stale_ok=True)
    rows = [
        {
            "id": r["team_id"],
            "name": r["team"],
            "aliases": [
                r.get("team_short_name"),
                r.get("team_tla"),
                _ENGLISH_NAMES.get(r["team_id"]),
            ],
            "crest": r.get("team_crest"),
            "competition": data.get("competition"),
        }
        for r in data["standings"]
        if r.get("team_id")
    ]
    return {"rows": rows, "stale": data["stale"]}


async def _player_rows(competition: str) -> dict[str, Any]:
    data = await _scorer_list(competition)
    rows = [
        {
            "id": r["player_id"],
            "name": r["player_name"],
            "aliases": [],
            "team": r["team"],
            "team_id": r["team_id"],
        }
        for r in data["scorers"]
        if r.get("player_id")
    ]
    return {"rows": rows, "stale": data["stale"]}


async def _search_rows(kind: str) -> list[dict[str, Any]]:
    """Every "teams" or "players" row. Loaded apart, so a club lookup doesn't spend quota on players."""
    load = _team_rows if kind == "teams" else _player_rows
    sources = _search_sources[kind]
    async with _search_lock:
        if _search_expires[kind] <= time.monotonic():
            results = await asyncio.gather(
                *(load(c) for c in SEASON_STATS_COMPETITIONS), return_exceptions=True
            )
            for competition, result in zip(SEASON_STATS_COMPETITIONS, results):
                if isinstance(result, BaseException):
                    logger.warning("Search kept old %s for %s: %s", kind, competition, result)
                elif result["rows"] or competition not in sources:
                    sources[competition] = result["rows"]
            failed = any(_is_failed_or_stale(r) for r in results)
            _search_expires[kind] = time.monotonic() + (
                _SEARCH_RETRY_TTL if failed else _SEARCH_TTL
            )
    rows: dict[int, dict[str, Any]] = {}
    for c in SEASON_STATS_COMPETITIONS:
        for row in sources.get(c, []):
            rows.setdefault(row["id"], row)
    return list(rows.values())


def _is_search_complete(kind: str) -> bool:
    return len(_search_sources[kind]) == len(SEASON_STATS_COMPETITIONS)


def _matches(rows: list[dict[str, Any]], needle: str, limit: int) -> list[dict[str, Any]]:
    """Rows whose names contain `needle`, or a word starting with each of its words
    ("celta vigo"). Whole words come first, then starts of words."""
    if not needle:
        return []
    scored = []
    for row in rows:
        words = " ".join(fold(n) for n in [row["name"], *row["aliases"]] if n)
        has_each_word = all(f" {word}" in f" {words}" for word in needle.split())
        if needle in words or has_each_word:
            is_whole = f" {needle} " in f" {words} "
            is_word_start = f" {needle}" in f" {words}"
            scored.append((not is_whole, not is_word_start, row))
    scored.sort(key=lambda match: match[:2])
    return [{k: v for k, v in row.items() if k != "aliases"} for *_, row in scored[:limit]]


async def search(query: str, limit: int = 8) -> dict[str, list[dict[str, Any]]]:
    """Teams and scorers matching `query`, ignoring case and accents."""
    needle = fold(query).strip()
    teams, players = await _search_rows("teams"), await _search_rows("players")
    if not any(_search_sources.values()):
        raise SearchUnavailableError("No search sources could be loaded")
    return {"teams": _matches(teams, needle, limit), "players": _matches(players, needle, limit)}


async def search_teams(query: str, limit: int = 8) -> list[dict[str, Any]]:
    teams = _matches(await _search_rows("teams"), fold(query).strip(), limit)
    # The club may be in a league that failed to load, so don't report it as unknown.
    if not teams and not _is_search_complete("teams"):
        raise SearchUnavailableError("Some leagues have not loaded yet")
    return teams


async def search_ids() -> dict[str, list[int]]:
    """Every team and scorer id that search can find, for the sitemap."""
    teams, players = await _search_rows("teams"), await _search_rows("players")
    # A league missing after a restart would drop its pages from the sitemap.
    if not (_is_search_complete("teams") and _is_search_complete("players")):
        raise SearchUnavailableError("Some search sources have not loaded yet")
    return {"teams": [t["id"] for t in teams], "players": [p["id"] for p in players]}


async def get_team_info(team_id: int) -> dict[str, Any]:
    """Get team details including squad."""
    data = await _api_request(f"/teams/{team_id}", ttl=_TTL_PROFILE, is_stale_ok=True)

    squad = [
        {"name": p.get("name"), "position": p.get("position"), "nationality": p.get("nationality")}
        for p in data.get("squad", [])
    ]

    return {
        "id": data.get("id"),
        "name": data.get("name"),
        "venue": data.get("venue"),
        "coach": (data.get("coach") or {}).get("name"),
        "squad": squad,
        "stale": data.get("stale", False),
    }


async def get_team_details(team_id: int) -> dict[str, Any]:
    """Get detailed team information including squad."""
    data = await _api_request(f"/teams/{team_id}", ttl=_TTL_PROFILE, is_stale_ok=True)

    squad = []
    for player in data.get("squad", []):
        squad.append(
            {
                "id": player.get("id"),
                "name": player.get("name"),
                "position": player.get("position"),
                "nationality": player.get("nationality"),
                "dateOfBirth": player.get("dateOfBirth"),
                "shirtNumber": player.get("shirtNumber"),
            }
        )

    return {
        "id": data.get("id"),
        "name": data.get("name"),
        "shortName": data.get("shortName"),
        "crest": _crest(data),
        "venue": data.get("venue"),
        "founded": data.get("founded"),
        "clubColors": data.get("clubColors"),
        "coach": data.get("coach", {}).get("name") if data.get("coach") else None,
        "squad": squad,
        "stale": data.get("stale", False),
    }


def _team_match(match: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": match.get("id"),
        "date": match.get("utcDate"),
        "status": match.get("status"),
        "homeTeam": {
            "id": match.get("homeTeam", {}).get("id"),
            "name": match.get("homeTeam", {}).get("name"),
            "crest": _crest(match.get("homeTeam", {})),
        },
        "awayTeam": {
            "id": match.get("awayTeam", {}).get("id"),
            "name": match.get("awayTeam", {}).get("name"),
            "crest": _crest(match.get("awayTeam", {})),
        },
        "score": {
            "fullTime": _match_score(match.get("score", {})),
            "penalties": (match.get("score") or {}).get("penalties"),
        },
        "competition": {"name": match.get("competition", {}).get("name")},
    }


def is_kickoff_past(status: str, utc_date: str | None) -> bool:
    """Saved data can still call a match upcoming after it was played."""
    now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    # SCHEDULED means the time isn't confirmed, so only its date counts.
    precision = 10 if status == "SCHEDULED" else len(now)
    return utc_date is not None and utc_date[:precision] < now[:precision]


async def get_team_matches(team_id: int, limit: int = 10) -> dict[str, Any]:
    """Latest finished matches (oldest first) plus the next scheduled ones."""
    limit = max(1, min(int(limit), 50))
    # Unfiltered = the whole season in one request; the API's own `limit` keeps the
    # *earliest* matches, which went stale as the season progressed.
    data = await _api_request(f"/teams/{team_id}/matches", ttl=_TTL_FINISHED, is_stale_ok=True)
    season = data.get("matches", [])
    finished = [m for m in season if m.get("status") == "FINISHED"]
    upcoming = [
        m
        for m in season
        if m.get("status") in {"SCHEDULED", "TIMED"}
        and not is_kickoff_past(m["status"], m.get("utcDate"))
    ]
    return {
        "stale": data.get("stale", False),
        "matches": [_team_match(m) for m in finished[-limit:]],
        "upcoming": [_team_match(m) for m in upcoming[:5]],
    }


_MATCH_DETAIL_TTL = 20  # seconds — shorter TTL for live match data


_H2H_TTL = 3600  # past meetings don't change


async def get_match(match_id: int) -> dict[str, Any]:
    """Score, status and context (form before kickoff, current table, head-to-head).

    Goals, bookings and line-ups are paid-tier only on Football-Data.
    """
    data = await _api_request(f"/matches/{match_id}", ttl=_MATCH_DETAIL_TTL)
    home, away = data.get("homeTeam", {}), data.get("awayTeam", {})
    competition = data.get("competition", {})
    score = data.get("score", {})
    context = await _match_context(
        match_id, home.get("id"), away.get("id"), competition.get("code", ""), data.get("utcDate")
    )
    referee = next(
        (r["name"] for r in data.get("referees", []) if r.get("type") == "REFEREE"), None
    )
    return {
        "id": data.get("id"),
        "status": data.get("status"),
        "minute": data.get("minute"),
        "utc_date": data.get("utcDate"),
        "competition": competition.get("name"),
        "matchday": data.get("matchday"),
        "stage": data.get("stage"),
        "referee": referee,
        "home_team": {**_side(home), **context["home"]},
        "away_team": {**_side(away), **context["away"]},
        "score": {
            "full_time": _match_score(score),
            "half_time": score.get("halfTime") or {"home": None, "away": None},
            "penalties": score.get("penalties"),
            "duration": score.get("duration"),
        },
        "head_to_head": context["head_to_head"],
    }


def _side(team: dict[str, Any]) -> dict[str, Any]:
    return {"id": team.get("id"), "name": team.get("name"), "crest": _crest(team)}


# Form, table and head-to-head barely move during a match, so they are cached per match
# (briefly after a failure) and live polling only refetches the score.
_CONTEXT_TTL = 600
_CONTEXT_RETRY_TTL = 60
_match_contexts: dict[int, tuple[float, dict[str, Any]]] = {}


async def _match_context(
    match_id: int, home_id: int | None, away_id: int | None, code: str, kickoff: str | None
) -> dict[str, Any]:
    cached = _match_contexts.get(match_id)
    if cached and cached[0] > time.monotonic():
        return cached[1]

    async def form(team_id: int | None) -> dict[str, Any]:
        if not team_id:
            return {"matches": []}
        team = await get_team_matches(team_id, limit=10)
        matches = [m for m in team["matches"] if not kickoff or m["date"] < kickoff][-5:]
        return {"matches": matches, "stale": team["stale"]}

    results = await asyncio.gather(
        _api_request(
            f"/matches/{match_id}/head2head", {"limit": 6}, ttl=_H2H_TTL, is_stale_ok=True
        ),
        form(home_id),
        form(away_id),
        get_standings(code),
        return_exceptions=True,
    )
    h2h, home_recent, away_recent, table = results
    for result in results:
        if isinstance(result, BaseException):
            logger.warning("Match %s context partly unavailable: %s", match_id, result)
    rows = {} if isinstance(table, BaseException) else {r["team_id"]: r for r in table["standings"]}

    def side(team_id: int | None, recent: Any) -> dict[str, Any]:
        row = rows.get(team_id, {})
        return {
            "position": row.get("position"),
            "points": row.get("points"),
            "recent": [] if isinstance(recent, BaseException) else recent["matches"],
        }

    context = {
        "home": side(home_id, home_recent),
        "away": side(away_id, away_recent),
        "head_to_head": []
        if isinstance(h2h, BaseException)
        else [_team_match(m) for m in h2h.get("matches", []) if m.get("id") != match_id][:5],
    }
    failed = any(_is_failed_or_stale(r) for r in results)
    _match_contexts[match_id] = (
        time.monotonic() + (_CONTEXT_RETRY_TTL if failed else _CONTEXT_TTL),
        context,
    )
    return context


async def get_player_details(player_id: int) -> dict[str, Any]:
    """Get player details."""
    data = await _api_request(f"/persons/{player_id}", ttl=_TTL_PROFILE, is_stale_ok=True)

    current_team = data.get("currentTeam")
    team_info = None
    if current_team:
        team_info = {
            "id": current_team.get("id"),
            "name": current_team.get("name"),
            "crest": _crest(current_team),
        }

    season_stats, is_partial = await get_player_season_stats(player_id)
    return {
        "id": data.get("id"),
        "name": data.get("name"),
        "firstName": data.get("firstName"),
        "lastName": data.get("lastName"),
        "dateOfBirth": data.get("dateOfBirth"),
        "nationality": data.get("nationality"),
        "position": data.get("position"),
        "shirtNumber": data.get("shirtNumber"),
        "currentTeam": team_info,
        "seasonStats": season_stats,
        "isPartial": is_partial,
        "stale": data.get("stale", False),
    }


def dump_cache() -> list[tuple[str, float, dict]]:
    """Export every entry still usable (fresh or as a fallback) as (key, expires_at, payload).

    Called at shutdown to persist the cache to durable storage.
    """
    now = time.monotonic()
    return [
        (k, exp, v)
        for k, (exp, v) in list(_response_cache.items())
        if exp + MAX_STALE_SECONDS > now
    ]


def load_cache(entries: list[tuple[str, float, dict]]) -> None:
    """Populate cache from (key, monotonic_expires_at, payload) tuples.

    Called at startup after converting persisted wall-clock times back to monotonic.
    """
    for key, mono_expires, payload in entries:
        _response_cache[key] = (mono_expires, payload)


async def get_head_to_head(team1_id: int, team2_id: int, limit: int = 10) -> dict[str, Any]:
    """Finished meetings, newest first, with a tally of all of them.

    The provider lists past meetings only for a given match, so the two must meet this season.
    """
    pair = {team1_id, team2_id}

    def meetings(data: dict[str, Any]) -> list[dict[str, Any]]:
        matches = [_team_match(m) for m in data.get("matches", [])]
        return [m for m in matches if {m["homeTeam"]["id"], m["awayTeam"]["id"]} == pair]

    season = await _api_request(f"/teams/{team1_id}/matches", ttl=_TTL_FINISHED, is_stale_ok=True)
    this_season = meetings(season)
    if not this_season:
        raise ValueError(
            "No league or Champions League match between these clubs is listed this season, "
            "so their past meetings aren't available"
        )
    history = await _api_request(
        f"/matches/{this_season[0]['id']}/head2head",
        {"limit": 50},
        ttl=_H2H_TTL,
        is_stale_ok=True,
    )

    by_id = {m["id"]: m for m in meetings(history) + this_season}
    played = sorted(
        (
            m
            for m in by_id.values()
            if m["status"] == "FINISHED" and m["score"]["fullTime"]["home"] is not None
        ),
        key=lambda m: m["date"],
        reverse=True,
    )
    wins = {team1_id: 0, team2_id: 0}
    for m in played:
        home, away = m["score"]["fullTime"]["home"], m["score"]["fullTime"]["away"]
        if home != away:
            wins[(m["homeTeam"] if home > away else m["awayTeam"])["id"]] += 1

    return {
        "stale": season.get("stale", False) or history.get("stale", False),
        "note": "Tell the user this counts league and Champions League meetings from recent years, "
        "not domestic cups or older games. 0 played doesn't mean they have never met.",
        "since": played[-1]["date"] if played else None,
        "summary": {
            "played": len(played),
            "team1_wins": wins[team1_id],
            "team2_wins": wins[team2_id],
            "draws": len(played) - sum(wins.values()),
        },
        "matches": played[: max(1, min(int(limit), 50))],
    }
