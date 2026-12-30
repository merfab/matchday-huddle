"""Daily soccer brief generator (cron entrypoint).

Run by a scheduled job each morning. Delegates to
src.daily_brief.generate_brief (Kimi research + a single Claude Messages API
call) and saves the Markdown to backend/data/briefs/YYYY-MM-DD.md for the
frontend to surface.

Usage:
    python backend/scripts/daily_brief.py            # today (UTC)
    python backend/scripts/daily_brief.py 2026-06-04 # explicit date
"""

import asyncio
import logging
import sys
from datetime import UTC, datetime
from pathlib import Path

from dotenv import load_dotenv

SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = SCRIPT_DIR.parent
ENV_PATH = BACKEND_DIR / ".env"
BRIEFS_DIR = BACKEND_DIR / "data" / "briefs"

# Make `from src import ...` resolvable when invoked from any cwd.
sys.path.insert(0, str(BACKEND_DIR))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger(__name__)


def _parse_date(argv: list[str]) -> str:
    if len(argv) >= 2:
        try:
            return datetime.strptime(argv[1], "%Y-%m-%d").date().isoformat()
        except ValueError:
            sys.exit(f"error: bad date argument {argv[1]!r}, expected YYYY-MM-DD")
    return datetime.now(UTC).date().isoformat()


async def _run(date_iso: str) -> int:
    # Defer import until after load_dotenv so MOONSHOT/ANTHROPIC/FOOTBALL keys are set.
    from src.daily_brief import generate_brief

    logger.info("Generating daily brief for %s", date_iso)
    markdown = await generate_brief(date_iso)

    BRIEFS_DIR.mkdir(parents=True, exist_ok=True)
    output_path = BRIEFS_DIR / f"{date_iso}.md"
    output_path.write_text(markdown, encoding="utf-8")
    logger.info("Wrote brief to %s (%d bytes)", output_path, len(markdown.encode("utf-8")))
    return 0


def main() -> int:
    if not ENV_PATH.exists():
        ENV_PATH.touch()
    load_dotenv(ENV_PATH)

    date_iso = _parse_date(sys.argv)
    try:
        return asyncio.run(_run(date_iso))
    except Exception as exc:
        logger.error("Daily brief failed: %s", exc, exc_info=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
