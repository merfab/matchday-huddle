"""Record finished World Cup knockout results into the bracket as games end.

Reads finished knockout fixtures from Football-Data, maps each to its bracket
match id (r32_1 … final) via the teams' fixed paths through BRACKET_MATCHES /
BRACKET_FLOW, decides the winner (including penalty shootouts), and PUTs them to
the bracket admin endpoint, which recomputes the leaderboard.

Idempotent: every decided result is re-sent each run, so a missed run self-heals
and re-sending an unchanged result is a no-op for standings.

Usage (CI or local), with env:
    FOOTBALL_DATA_API_KEY - read fixtures
    BRACKET_ADMIN_TOKEN   - admin token for the deployed API (x-admin-token)
    BRACKET_API_URL       - API base URL (default https://api.matchdayhuddle.com)

    python backend/scripts/record_results.py
"""

import asyncio
import logging
import os
import sys
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = SCRIPT_DIR.parent
ENV_PATH = BACKEND_DIR / ".env"
DEFAULT_API_URL = "https://api.matchdayhuddle.com"
SLUG = "wc-2026"  # bracket tournament slug (admin API)
FOOTBALL_COMPETITION = "world_cup"  # Football-Data competition code (fixtures)

sys.path.insert(0, str(BACKEND_DIR))

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

# Football-Data knockout stages -> bracket round codes. THIRD_PLACE has no
# bracket match (the playoff is intentionally not part of the pick set).
STAGE_TO_ROUND = {
    "LAST_32": "r32",
    "LAST_16": "r16",
    "QUARTER_FINALS": "qf",
    "SEMI_FINALS": "sf",
    "FINAL": "final",
}


def _team_paths(
    bracket_matches: dict[str, dict[str, str]],
    bracket_flow: dict[str, tuple[str, str]],
    round_by_match: dict[str, str],
) -> dict[str, dict[str, str]]:
    """Map each R32 team -> {round_code: match_id} along its bracket path.

    A team's whole knockout path is fixed by its R32 match: that match feeds one
    R16 match, which feeds one QF, and so on. So whichever round a team is later
    found playing in, its match id is path[team][round].
    """
    next_round: dict[str, str] = {}
    for parent, (feeder_a, feeder_b) in bracket_flow.items():
        next_round[feeder_a] = parent
        next_round[feeder_b] = parent

    paths: dict[str, dict[str, str]] = {}
    for match_id, match in bracket_matches.items():
        for team in (match["home"], match["away"]):
            path: dict[str, str] = {}
            cur: str | None = match_id
            while cur:
                path[round_by_match[cur]] = cur
                cur = next_round.get(cur)
            paths[team] = path
    return paths


def _winner_team(fixture: dict[str, Any]) -> str | None:
    """Winner of a finished fixture, or None if not finished/undecided."""
    if fixture.get("status") != "FINISHED":
        return None
    result = fixture.get("winner")
    if result == "HOME_TEAM":
        return fixture.get("home_team")
    if result == "AWAY_TEAM":
        return fixture.get("away_team")
    # Regulation draw decided on penalties.
    home_pens, away_pens = fixture.get("home_penalties"), fixture.get("away_penalties")
    if home_pens is not None and away_pens is not None and home_pens != away_pens:
        return fixture.get("home_team") if home_pens > away_pens else fixture.get("away_team")
    return None


def _map_results(
    fixtures: list[dict[str, Any]], paths: dict[str, dict[str, str]]
) -> dict[str, str]:
    """Build {match_id: winner_team} for finished knockout fixtures."""
    results: dict[str, str] = {}
    for fixture in fixtures:
        round_code = STAGE_TO_ROUND.get(fixture.get("stage"))
        if not round_code:
            continue
        winner = _winner_team(fixture)
        if not winner:
            continue
        path = paths.get(winner)
        if path and round_code in path:
            results[path[round_code]] = winner
        else:
            # Winner isn't a known bracket team — almost always a feed name that
            # doesn't match the group-stage name we stored (see bracket.TEAM_ALIASES).
            # Silently skipping would zero out everyone who picked this match, so
            # make it loud: a mapped alias is the fix, not a code change here.
            logger.warning(
                "Unmapped %s winner %r (%s vs %s) — result dropped; add a TEAM_ALIASES entry.",
                round_code,
                winner,
                fixture.get("home_team"),
                fixture.get("away_team"),
            )
    return results


async def _run() -> int:
    import src.bracket as bracket
    from src.tools import football_api

    fixtures = (
        await football_api.get_fixtures(FOOTBALL_COMPETITION, status="FINISHED", limit=50)
    ).get("fixtures", [])
    await football_api.close_client()

    paths = _team_paths(bracket.BRACKET_MATCHES, bracket.BRACKET_FLOW, bracket.ROUND_BY_MATCH)
    results = _map_results(fixtures, paths)
    if not results:
        logger.info("No finished knockout results to record yet.")
        return 0

    # Once the final is decided the tournament is over: every knockout match should
    # have mapped. A short count means a result was dropped (e.g. name mismatch above)
    # and the leaderboard would score on a partial bracket — surface it loudly.
    expected = len(bracket.MATCH_ORDER)
    if "final" in results and len(results) < expected:
        missing = [m for m in bracket.MATCH_ORDER if m not in results]
        logger.warning(
            "Final recorded but only %d/%d knockout results mapped; missing: %s",
            len(results),
            expected,
            ", ".join(missing),
        )

    token = os.getenv("BRACKET_ADMIN_TOKEN", "").strip()
    if not token:
        logger.error("BRACKET_ADMIN_TOKEN is not set; cannot record results.")
        return 1
    api_url = os.getenv("BRACKET_API_URL", DEFAULT_API_URL).strip().rstrip("/")

    resp = httpx.put(
        f"{api_url}/api/bracket/results",
        headers={"x-admin-token": token},
        json={
            "tournament_slug": SLUG,
            "results": results,
            "source": "football-data",
            "source_ref": "record_results.py",
        },
        timeout=30,
    )
    resp.raise_for_status()
    logger.info(
        "Recorded %d knockout result(s): %s",
        len(results),
        ", ".join(f"{m}={w}" for m, w in sorted(results.items())),
    )
    return 0


def main() -> int:
    if ENV_PATH.exists():
        load_dotenv(ENV_PATH)
    try:
        return asyncio.run(_run())
    except Exception as exc:
        logger.error("record_results failed: %s", exc, exc_info=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
