"""Fill the World Cup bracket with real teams as group positions lock.

Reads live WC standings and, for every group whose four teams have all played
their three matches, maps the group winner to seed "1<X>" and the runner-up to
"2<X>" (e.g. Group A winner -> "1A"). Results are merged into
backend/data/bracket_resolved.json, which backend/src/bracket.py applies to the
seed placeholders at import.

The eight best-third-placed slots ("3rd-1".."3rd-8") fill once the group stage
concludes and FIFA's routing chart is set: each third-placed team is simply the
Round-of-32 opponent of a known group winner, so we read them off the official
R32 fixtures (see _resolve_third_places).

Usage (from repo root, with FOOTBALL_DATA_API_KEY in backend/.env):
    python backend/scripts/fill_bracket.py
Re-run as more groups finish; it merges, never clobbers already-resolved seeds.
"""

import asyncio
import json
import logging
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = SCRIPT_DIR.parent
ENV_PATH = BACKEND_DIR / ".env"
OVERLAY_PATH = BACKEND_DIR / "data" / "bracket_resolved.json"

sys.path.insert(0, str(BACKEND_DIR))

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def _resolve_finished_groups(standings: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Map "1<X>"/"2<X>" -> {name, id, tla, crest} for every finished group.

    A group is finished when it has four teams all on three played matches; its
    final 1st/2nd are then settled. Unfinished groups are skipped. The crest URL
    is taken verbatim from the API (its format is irregular: id.svg, slug.svg,
    even id.png), and tla is the FIFA 3-letter code shown in the bracket.
    """
    by_group: dict[str, list[dict[str, Any]]] = {}
    for entry in standings:
        group = entry.get("group")
        if group:
            by_group.setdefault(group, []).append(entry)

    resolved: dict[str, dict[str, Any]] = {}
    for group, entries in by_group.items():
        letter = group.replace("_", " ").split()[-1].upper()  # "GROUP A"/"GROUP_A" -> "A"
        if len(entries) != 4 or not all(e.get("played") == 3 for e in entries):
            continue
        ordered = sorted(entries, key=lambda e: e.get("position") or 99)
        for seed, team in ((f"1{letter}", ordered[0]), (f"2{letter}", ordered[1])):
            if team.get("team") and team.get("team_id") is not None:
                resolved[seed] = {
                    "name": team["team"],
                    "id": team["team_id"],
                    "tla": team.get("team_tla"),
                    "crest": team.get("team_crest"),
                }
    return resolved


# The eight R32 ties that pair a group winner with a best-third-placed team.
# Mirrors BRACKET_MATCHES in src/bracket.py: the third team in each tie is the
# winner's Round-of-32 opponent. Keep in sync if the routing ever changes.
_WINNER_TO_THIRD = {
    "1E": "3rd-1", "1I": "3rd-2", "1A": "3rd-3", "1L": "3rd-4",
    "1D": "3rd-5", "1G": "3rd-6", "1B": "3rd-7", "1K": "3rd-8",
}  # fmt: skip


def _team_from_fixture(fx: dict[str, Any], side: str) -> dict[str, Any]:
    return {
        "name": fx.get(f"{side}_team"),
        "id": fx.get(f"{side}_team_id"),
        "tla": fx.get(f"{side}_team_tla"),
        "crest": fx.get(f"{side}_team_crest"),
    }


def _resolve_third_places(
    group_seeds: dict[str, dict[str, Any]], fixtures: list[dict[str, Any]]
) -> dict[str, dict[str, Any]]:
    """Map "3rd-N" -> team for each best-third slot, read off the official R32.

    Each third-placed team is the Round-of-32 opponent of a known group winner
    (whoever plays Group E's winner fills "3rd-1", etc.). Needs the winners
    already resolved and the R32 fixtures populated; ties with a TBD side are
    skipped, so this is a no-op until the draw is complete.
    """
    pairs = [
        (_team_from_fixture(fx, "home"), _team_from_fixture(fx, "away"))
        for fx in fixtures
        if fx.get("stage") == "LAST_32" and fx.get("home_team") and fx.get("away_team")
    ]
    resolved: dict[str, dict[str, Any]] = {}
    for winner_seed, third_seed in _WINNER_TO_THIRD.items():
        winner = group_seeds.get(winner_seed)
        if not winner:
            continue
        for home, away in pairs:
            if home["name"] == winner["name"]:
                resolved[third_seed] = away
                break
            if away["name"] == winner["name"]:
                resolved[third_seed] = home
                break
    return resolved


async def _run() -> int:
    from src.tools import football_api

    standings = (await football_api.get_standings("world_cup")).get("standings", [])
    fixtures = (await football_api.get_fixtures("world_cup", limit=50)).get("fixtures", [])
    await football_api.close_client()

    newly = _resolve_finished_groups(standings)
    if not newly:
        logger.info("No fully-finished groups yet; nothing to fill.")
        return 0
    newly.update(_resolve_third_places(newly, fixtures))

    existing: dict[str, Any] = {}
    if OVERLAY_PATH.exists():
        existing = json.loads(OVERLAY_PATH.read_text(encoding="utf-8"))
    merged = {**existing, **newly}

    OVERLAY_PATH.parent.mkdir(parents=True, exist_ok=True)
    OVERLAY_PATH.write_text(
        json.dumps(merged, indent=2, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8"
    )
    logger.info(
        "Resolved %d seeds (%d total): %s",
        len(newly),
        len(merged),
        ", ".join(f"{s}={v['name']}" for s, v in sorted(newly.items())),
    )
    return 0


def main() -> int:
    if ENV_PATH.exists():
        load_dotenv(ENV_PATH)
    try:
        return asyncio.run(_run())
    except Exception as exc:
        logger.error("fill_bracket failed: %s", exc, exc_info=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
