"""Daily soccer brief generator (Kimi research + Claude writer).

Hybrid pipeline that replaced the Anthropic Managed Agents version:

  1. Authoritative match data is pulled directly from football_api (real
     scorelines, not scraped).
  2. Kimi (the existing LangGraph chat agent) does the research half — free
     DuckDuckGo search + news tools — to gather goalscorers, storylines, and
     around-the-game news. We reuse build_graph() with a research-specific system
     prompt rather than duplicating the agent loop.
  3. Claude writes the final brief in ONE plain Messages API call
     (Claude Sonnet) — no Managed Agents session, no container, no server
     tools — which is where the cost savings come from.

The script entrypoint lives in scripts/daily_brief.py; this module owns the
pipeline so it stays testable in isolation.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from anthropic import AsyncAnthropic
from langchain_core.messages import HumanMessage, SystemMessage

from src.graph import build_graph
from src.llm import get_chat_model
from src.tools import football_api

# The brief covers European club football, so a "matchday" is a European calendar
# day. London time keeps late kickoffs (a ~21:00 CET / 20:00 UK game) on the
# correct day; only games crossing local midnight straddle, which is rare.
_BRIEF_TZ = ZoneInfo("Europe/London")

# Top-five European leagues + the Champions League — the app's own league nav.
# Maps football_api competition codes to the labels shown in the brief.
_BRIEF_COMPETITIONS: dict[str, str] = {
    "premier_league": "Premier League",
    "la_liga": "La Liga",
    "bundesliga": "Bundesliga",
    "serie_a": "Serie A",
    "ligue_1": "Ligue 1",
    "champions_league": "Champions League",
}

logger = logging.getLogger(__name__)

# Sonnet for reliable multi-section structure adherence on the brief; still ~1-2 cents
# per run, far below the old Managed Agents runtime. Haiku tended to drop the
# "Top stories" heading and run bold leads together.
WRITER_MODEL = "claude-sonnet-4-6"
# Headroom for adaptive thinking plus the <500-word brief; non-streaming stays under timeouts.
_MAX_OUTPUT_TOKENS = 8192

# How far back/forward to pull each league's fixtures for the "yesterday"/"today" context.
_RECENT_LIMIT = 20
_UPCOMING_LIMIT = 20

RESEARCH_SYSTEM_PROMPT = (
    "You are a soccer research assistant gathering raw notes for an editor. "
    "Use the search and news tools to find 4 to 6 genuinely material stories from "
    "around the European game for the given date: marquee transfers, manager moves, "
    "significant injuries, disciplinary or governance rulings, and title-race or "
    "European storylines. The listed recent results and upcoming fixtures are context: "
    "note a match only if it drives a bigger story. "
    "Favor sources from the last 7 days for anything time-sensitive. Return concise "
    "bullet notes only — no headings, no markdown structure, no preamble. These are "
    "internal notes, not the final brief. If you cannot verify a name or fact, omit it."
)

BRIEF_SYSTEM_PROMPT = """You are a soccer news editor. From the verified fixture data and \
research notes you are given, write a CONCISE, FACTUALLY ACCURATE daily brief in Markdown \
on the top stories in European club football: the top five leagues (Premier League, La Liga, \
Bundesliga, Serie A, Ligue 1) and the Champions League.

INPUTS
- VERIFIED FIXTURES: yesterday's results (with scorelines) and today's fixtures, each prefixed
  with its competition. They are context and the source of truth for any score you mention;
  never contradict them. Scores and fixtures have their own pages, so do NOT list or recap
  matches: mention one only when it drives a bigger story (a title-race swing, a sacking).
- RESEARCH NOTES: transfers, manager news, injuries, rulings, and storylines. Only state a
  fact the notes or fixtures actually support. When in doubt, leave it out.

ACCURACY
- Never name a coach, captain, scorer, or transfer unless a research note supports it as current.
- Fewer correct bullets beat more bullets with one wrong fact.

STYLE
- Refer to clubs by their common short name (Arsenal, Atlético Madrid, Bournemouth, PSG,
  Leverkusen, Mainz), not the full legal name (Arsenal FC, Club Atlético de Madrid). Keep it
  recognizable; never rename a club into a different one.
- Name the competition in the sentence when it matters, never in the bold lead.
- Be concise and specific: one to two tight sentences per story. Cut filler like "a solid
  performance" or "a statement of intent".
- Pick 3 to 5 stories, most important first. If the notes contain no material story, write
  one plain line saying there is no standout story today rather than padding.

PUNCTUATION
- No em-dashes (—) anywhere. Use commas, periods, or colons. Hyphen-minus (-) for compounds
  and en-dash (–) for scores ("Arsenal 1–1 Chelsea") are fine.

FORMAT — follow this skeleton EXACTLY. Output ONLY the brief: nothing before the H1, no
"Sources", no URLs, no other `##` sections. Every story is its own Markdown bullet that starts
with "- " on its own line, with a blank line between bullets and a blank line around the
heading. The bold lead and its sentences stay in the SAME bullet. NEVER run two bold leads
together.

# Soccer Brief: {date}

## Top stories

- **Short headline phrase.** One to two sentences on a transfer, manager move, injury, ruling, or title/European race.

- **Short headline phrase.** One to two sentences.

BOLD LEAD RULES: a short headline phrase, never a scoreline, competition label, or kickoff time.

Keep the whole brief under 350 words. Neutral, factual, no fluff."""

# --- Post-processing -------------------------------------------------------
# Em-dashes are banned in the brief style; collapse them to a comma. En-dashes for
# scores (1–1) and hyphen-minus (-) are left alone.
_EMDASH_RE = re.compile(r"\s*—\s*")
# Models occasionally leave inline <cite ...> tags; strip the tags, keep the text.
_CITE_TAG_RE = re.compile(r"</?cite\b[^>]*>", re.IGNORECASE)
# Trim metadata that sometimes trails a bold match lead, e.g.
# "**Spain 4–0 Saudi Arabia (Group H).**" -> "**Spain 4–0 Saudi Arabia.**".
_MATCH_HEADING_RE = re.compile(
    r"\*\*\s*"
    r"([^*,(]+?(?: vs\.| \d{1,2}\s*[–-]\s*\d{1,2}) [^*,(]+?)"
    r"\s*(?:,|\()[^*]*?\.?\*\*"
)
# A bold lead, e.g. "**Norway 3–2 Senegal.**". Used to guarantee one lead per bullet.
_LEAD_RE = re.compile(r"\*\*[^*\n]+?\*\*")
# A lead's closing "**" glued straight onto the prose (".**Word" / ":**Word").
_LEAD_GLUE_RE = re.compile(r"([.:])\*\*(?=\w)")


def _strip_cite_tags(text: str) -> str:
    return _CITE_TAG_RE.sub("", text)


def _strip_emdashes(text: str) -> str:
    return _EMDASH_RE.sub(", ", text)


def _space_after_lead(text: str) -> str:
    """Insert the missing space when a bold lead is glued to its prose."""
    return _LEAD_GLUE_RE.sub(r"\1** ", text)


def _split_merged_bullets(text: str) -> str:
    """Each bullet must carry exactly one bold lead. If the writer crammed several
    leads onto one bullet (a rare lapse), split the extras onto their own bullets.
    A no-op on well-formed briefs, where every bullet already has a single lead."""
    out: list[str] = []
    for line in text.split("\n"):
        leads = list(_LEAD_RE.finditer(line)) if line.lstrip().startswith("- ") else []
        if len(leads) <= 1:
            out.append(line)
            continue
        for i, lead in enumerate(leads):
            end = leads[i + 1].start() if i + 1 < len(leads) else len(line)
            seg = line[lead.start() : end].strip()
            seg = re.sub(r"^\*\*\s+", "**", seg)  # drop a stray space after the opening **
            out.append(f"- {seg}")
    return "\n".join(out)


def _strip_match_metadata(text: str) -> str:
    return _MATCH_HEADING_RE.sub(r"**\1.**", text)


def _post_process(text: str) -> str:
    text = _strip_cite_tags(text)
    text = _strip_emdashes(text)
    text = _strip_match_metadata(text)
    text = _space_after_lead(text)
    text = _split_merged_bullets(text)
    return text.strip() + "\n"


# --- Pipeline --------------------------------------------------------------


def _local_date(utc_str: str | None):
    """European-time calendar date of a fixture's UTC kickoff (None if unparseable)."""
    if not utc_str:
        return None
    try:
        dt = datetime.fromisoformat(utc_str.replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt.astimezone(_BRIEF_TZ).date()


def _on_day(fixtures: list[dict[str, Any]], target) -> list[dict[str, Any]]:
    return [f for f in fixtures if _local_date(f.get("date")) == target]


def _format_fixtures(fixtures: list[dict[str, Any]], finished: bool) -> str:
    lines: list[str] = []
    for f in fixtures:
        home, away = f.get("home_team"), f.get("away_team")
        if not home or not away:
            continue
        comp = f.get("competition")
        prefix = f"{comp}: " if comp else ""
        if finished:
            hs, as_ = f.get("home_score"), f.get("away_score")
            score = f"{hs}-{as_}" if hs is not None and as_ is not None else "result pending"
            hp, ap = f.get("home_penalties"), f.get("away_penalties")
            if hp is not None and ap is not None:
                score += f" ({hp}-{ap} on penalties)"
            lines.append(f"- {prefix}{home} {score} {away}")
        else:
            lines.append(f"- {prefix}{home} vs {away}")
    return "\n".join(lines) if lines else "(none)"


async def _competition_fixtures(code: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(finished, upcoming) fixtures for one competition — best-effort.

    Uses the one-request dashboard helper (finished + upcoming from a single
    `/matches` call) so six competitions cost six upstream calls
    (one more, shared, while a match is on), not twelve —
    important on Football-Data's ~10 requests/minute free tier, where get_fixtures
    raises on 429 with no retry. Still best-effort: a league that errors (rate
    limit, outage) is skipped so the brief always publishes.
    """
    try:
        data = await football_api.get_dashboard_fixtures(
            code, limit_recent=_RECENT_LIMIT, limit_upcoming=_UPCOMING_LIMIT
        )
    except Exception as exc:  # one league failing must not sink the brief
        logger.warning("Skipping %s fixtures for the brief: %s", code, exc)
        return [], []
    return data.get("recent_fixtures", []), data.get("upcoming_fixtures", [])


async def _gather_fixtures(date_iso: str) -> tuple[str, str]:
    """Return (yesterday_results_text, today_fixtures_text), scoped by local date.

    The brief is dated `date_iso`: "yesterday" is the European day before it, "today"
    is `date_iso` itself. Scoping here (not in the prompt) keeps the writer's grounding
    to the right days, so a story never cites a stale result as yesterday's. Fixtures are gathered
    across the top-five leagues plus the Champions League and tagged with their
    competition so the writer can name it.
    """
    brief_day = datetime.fromisoformat(date_iso).date()
    yesterday = brief_day - timedelta(days=1)
    results: list[dict[str, Any]] = []
    fixtures: list[dict[str, Any]] = []
    for code, label in _BRIEF_COMPETITIONS.items():
        recent, upcoming = await _competition_fixtures(code)
        results.extend({**f, "competition": label} for f in _on_day(recent, yesterday))
        fixtures.extend({**f, "competition": label} for f in _on_day(upcoming, brief_day))
    return (
        _format_fixtures(results, finished=True),
        _format_fixtures(fixtures, finished=False),
    )


async def _kimi_research(date_iso: str, results_text: str, upcoming_text: str) -> str:
    """Reuse the LangGraph chat agent (Kimi + tools) to gather research notes."""
    task = (
        f"Gather research notes for the soccer brief dated {date_iso}.\n\n"
        f"Yesterday's results (verified):\n{results_text}\n\n"
        f"Today's fixtures (verified):\n{upcoming_text}\n\n"
        "Find 4 to 6 material stories from around the game (transfers, manager moves, "
        "injuries, rulings, title-race and European storylines). Use the matches above "
        "only as context."
    )
    try:
        graph = build_graph()
        result = await graph.ainvoke(
            {
                "messages": [HumanMessage(content=task)],
                "system_prompt_override": RESEARCH_SYSTEM_PROMPT,
            }
        )
        notes = result["messages"][-1].content
        return notes if isinstance(notes, str) else str(notes)
    except Exception as exc:  # research is best-effort; the brief can still use fixtures
        logger.warning(
            "Kimi research step failed, continuing with fixtures only: %s", exc, exc_info=True
        )
        return ""


def _build_writer_prompt(date_iso: str, results_text: str, upcoming_text: str, notes: str) -> str:
    return (
        f"Date: {date_iso}\n\n"
        f"VERIFIED FIXTURES — yesterday's results (context; never contradict):\n"
        f"{results_text}\n\n"
        f"VERIFIED FIXTURES — today's fixtures (context; never contradict):\n"
        f"{upcoming_text}\n\n"
        f"RESEARCH NOTES:\n{notes or '(none)'}\n\n"
        f"Write the brief for {date_iso}."
    )


async def _claude_write(user_content: str) -> str:
    """Primary writer: one Claude Messages API call from the supplied facts."""
    async with AsyncAnthropic() as client:
        response = await client.messages.create(
            model=WRITER_MODEL,
            max_tokens=_MAX_OUTPUT_TOKENS,
            # Adaptive thinking lets the model pick and rank the stories and
            # check facts against the supplied notes before writing.
            thinking={"type": "adaptive"},
            output_config={"effort": "medium"},
            system=BRIEF_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": user_content}],
        )
    return "".join(block.text for block in response.content if block.type == "text")


async def _kimi_write(user_content: str) -> str:
    """Fallback writer (Kimi) for when Claude is unavailable (usage cap, billing,
    outage). The post-process guardrail keeps the bullet structure correct."""
    response = await get_chat_model().ainvoke(
        [SystemMessage(content=BRIEF_SYSTEM_PROMPT), HumanMessage(content=user_content)]
    )
    return response.content if isinstance(response.content, str) else str(response.content)


async def generate_brief(date_iso: str) -> str:
    """Produce the post-processed Markdown brief for the given YYYY-MM-DD date.

    Claude (Sonnet) writes it for quality; if Claude is unavailable — usage cap,
    billing, or an outage — fall back to Kimi so the brief still publishes.
    """
    results_text, upcoming_text = await _gather_fixtures(date_iso)
    notes = await _kimi_research(date_iso, results_text, upcoming_text)
    prompt = _build_writer_prompt(date_iso, results_text, upcoming_text, notes)

    markdown = ""
    try:
        markdown = await _claude_write(prompt)
    except Exception as exc:
        logger.warning("Claude writer unavailable (%s); falling back to Kimi", exc)
    if not markdown.strip():
        markdown = await _kimi_write(prompt)
    if not markdown.strip():
        raise RuntimeError("Both Claude and Kimi returned an empty brief")
    return _post_process(markdown)
