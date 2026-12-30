"""Fantasy Premier League API client.

Proxies requests to the public FPL API (no auth required) with aggressive
caching: bootstrap-static is cached 1 hour, picks/manager data 5 minutes.
"""

import asyncio
import logging
import re
import time
from typing import Any

import httpx

from src.tools.football_api import fold

logger = logging.getLogger(__name__)

FPL_BASE = "https://fantasy.premierleague.com/api"

_BOOTSTRAP_TTL = 3600  # 1 hour — barely changes mid-GW
_MANAGER_TTL = 300  # 5 minutes
_SQUAD_TTL = 300  # 5 minutes

_client: httpx.AsyncClient | None = None
_client_lock = asyncio.Lock()
_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = asyncio.Lock()


async def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is not None:
        return _client
    async with _client_lock:
        if _client is None:
            _client = httpx.AsyncClient(
                base_url=FPL_BASE,
                timeout=httpx.Timeout(15.0, connect=5.0),
                headers={
                    "User-Agent": "Mozilla/5.0 (compatible; MatchdayHuddle/1.0)",
                    "Accept": "application/json",
                    "Referer": "https://fantasy.premierleague.com/",
                },
            )
    return _client


async def _get_cached(key: str) -> Any | None:
    now = time.monotonic()
    async with _cache_lock:
        item = _cache.get(key)
        if item is None:
            return None
        expires_at, payload = item
        if expires_at <= now:
            _cache.pop(key, None)
            return None
        return payload


async def _set_cached(key: str, payload: Any, ttl: int) -> None:
    now = time.monotonic()
    async with _cache_lock:
        _cache[key] = (now + ttl, payload)


class FPLUnavailableError(RuntimeError):
    """FPL is down, unreachable or in maintenance."""


async def _request(path: str, ttl: int) -> Any:
    cached = await _get_cached(path)
    if cached is not None:
        return cached
    client = await _get_client()
    try:
        response = await client.get(path)
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status == 404:
            raise ValueError("FPL manager not found (id may be wrong).")
        raise FPLUnavailableError(f"FPL API error {status}.")
    except httpx.RequestError as exc:
        raise FPLUnavailableError(f"FPL API unreachable: {exc}.")
    try:
        data = response.json()
    except ValueError:
        # FPL serves an HTML maintenance page with a 200 during gameweek updates.
        raise FPLUnavailableError("FPL API sent a non-JSON response.")
    await _set_cached(path, data, ttl)
    return data


async def get_bootstrap() -> dict[str, Any]:
    """Bootstrap data: all players, teams, gameweeks. Cached 1 hour."""
    return await _request("/bootstrap-static/", _BOOTSTRAP_TTL)


async def get_manager(manager_id: int) -> dict[str, Any]:
    """Manager summary + GW-by-GW history."""
    entry, history, bootstrap = await asyncio.gather(
        _request(f"/entry/{manager_id}/", _MANAGER_TTL),
        _request(f"/entry/{manager_id}/history/", _MANAGER_TTL),
        get_bootstrap(),
    )
    event: dict[str, Any] = next(
        (e for e in bootstrap.get("events", []) if e["id"] == entry["current_event"]), {}
    )

    gw_history = [
        {
            "event": gw["event"],
            "points": gw["points"],
            "total_points": gw["total_points"],
            "rank": gw["rank"],
            "overall_rank": gw.get("overall_rank"),
            "transfers": gw["event_transfers"],
            "transfers_cost": gw["event_transfers_cost"],
            "points_on_bench": gw.get("points_on_bench", 0),
        }
        for gw in history.get("current", [])
    ]

    return {
        "id": entry["id"],
        "first_name": entry["player_first_name"],
        "last_name": entry["player_last_name"],
        "team_name": entry["name"],
        "overall_rank": entry["summary_overall_rank"],
        "overall_points": entry["summary_overall_points"],
        "gw_points": entry["summary_event_points"],
        "gw_rank": entry["summary_event_rank"],
        "current_gw": entry["current_event"],
        "gw_average": event.get("average_entry_score"),
        "gw_highest": event.get("highest_score"),
        "gw_history": gw_history,
    }


async def get_squad(manager_id: int) -> dict[str, Any]:
    """Current GW picks with player details merged from bootstrap."""
    bootstrap, entry = await asyncio.gather(
        get_bootstrap(),
        _request(f"/entry/{manager_id}/", _MANAGER_TTL),
    )

    current_gw = entry.get("current_event")
    if not current_gw:
        return {"picks": [], "active_chip": None, "gw": None}

    picks_data = await _request(f"/entry/{manager_id}/event/{current_gw}/picks/", _SQUAD_TTL)

    players = {p["id"]: p for p in bootstrap.get("elements", [])}
    teams = {t["id"]: t for t in bootstrap.get("teams", [])}
    element_types = {et["id"]: et for et in bootstrap.get("element_types", [])}

    picks = []
    for pick in picks_data.get("picks", []):
        player = players.get(pick["element"], {})
        team = teams.get(player.get("team"), {})
        etype = element_types.get(player.get("element_type"), {})
        picks.append(
            {
                "position": pick["position"],  # 1-11 starters, 12-15 bench
                "is_captain": pick["is_captain"],
                "is_vice_captain": pick["is_vice_captain"],
                "multiplier": pick["multiplier"],
                "player_id": pick["element"],
                "player_name": player.get("web_name", "Unknown"),
                "team_short": team.get("short_name", ""),
                "team_code": team.get("code"),
                "news": player.get("news") or None,
                "position_type": etype.get("singular_name_short", ""),  # GK DEF MID FWD
                "position_type_id": player.get("element_type"),  # 1 2 3 4
                "gw_points": player.get("event_points", 0),
                "total_points": player.get("total_points", 0),
                "selected_by": player.get("selected_by_percent", "0"),
                "status": player.get(
                    "status", "a"
                ),  # a=available, i=injured, d=doubtful, s=suspended
            }
        )

    return {
        "picks": picks,
        "active_chip": picks_data.get("active_chip"),
        "gw": current_gw,
    }


_AVAILABILITY = {
    "a": "available",
    "d": "doubtful",
    "i": "injured",
    "s": "suspended",
    "n": "not available",
    "u": "left, on loan or not in the squad (see news)",
}
_SEASON_STATS = [
    "starts", "minutes", "goals_scored", "assists", "clean_sheets", "yellow_cards", "red_cards",
]  # fmt: skip


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", fold(text))


def _availability(player: dict[str, Any], clubs: dict[int, str]) -> dict[str, Any]:
    # FPL keeps a player who left or went on loan on their old club's list.
    club_key = "last_premier_league_club" if player["status"] == "u" else "club"
    return {
        "name": player["known_name"] or f"{player['first_name']} {player['second_name']}",
        club_key: clubs.get(player["team"]),
        "availability": _AVAILABILITY.get(player["status"], "unknown"),
        "news": player["news"] or None,
        "news_date": player["news_added"][:10] if player["news"] else None,
    }


async def find_players(name: str) -> list[dict[str, Any]]:
    """Premier League players matching every word of `name`: availability and season totals."""
    data = await get_bootstrap()
    clubs = {t["id"]: t["name"] for t in data["teams"]}
    words = _words(name)
    if not words:
        raise ValueError("Give a player's name")
    found = []
    for player in data["elements"]:
        usual_names = [_words(player["known_name"]), _words(player["web_name"])]
        all_words = _words(f"{player['first_name']} {player['second_name']}") + sum(usual_names, [])
        if all(any(word in part for part in all_words) for word in words):
            closeness = (words in usual_names, set(words) <= set(all_words), player["minutes"])
            found.append((closeness, player))
    found.sort(key=lambda match: match[0], reverse=True)
    return [
        {
            **_availability(p, clubs),
            "premier_league_this_season": {stat: p[stat] for stat in _SEASON_STATS},
        }
        for _, p in found[:8]
    ]


def _is_absent(player: dict[str, Any]) -> bool:
    if player["status"] == "u":  # Mostly players who left; the rest are unregistered.
        return "not included" in player["news"]
    return player["status"] != "a"


async def get_absences(club: str) -> list[dict[str, Any]]:
    """A Premier League club's injured, doubtful, suspended or otherwise unavailable players."""
    data = await get_bootstrap()
    clubs = {t["id"]: t["name"] for t in data["teams"]}
    ids = [id for id, name in clubs.items() if fold(name) == fold(club).strip()]
    if not ids:
        raise ValueError(f"Unknown club: {club}. Use one of: {', '.join(clubs.values())}")
    return [
        _availability(p, clubs) for p in data["elements"] if p["team"] == ids[0] and _is_absent(p)
    ]
