"""Statto, the chat agent.

Single agent for Champions League, Domestic Leagues, and World Cup.
The tool-calling loop is owned by the LangGraph workflow (see graph.py);
this module owns only the agent node, the state schema, and the @tool
registry.
"""

import json
import logging
from collections.abc import Sequence
from functools import cache
from typing import Annotated, Any, Literal, Required

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.tools import tool
from langgraph.graph import END
from langgraph.graph.message import add_messages
from typing_extensions import TypedDict

from src.llm import get_chat_model
from src.prompts import get_soccer_system_prompt
from src.tools import football_api, fpl_api, news, web_search, wiki

logger = logging.getLogger(__name__)

# Hard cap on agent <-> tools round-trips per chat turn. Prevents runaway
# loops if the model gets into a "search-and-rephrase" pattern, and bounds
# Moonshot spend per request.
MAX_TOOL_ITERATIONS = 8


# =============================================================================
# State Definition
# =============================================================================


class AgentState(TypedDict, total=False):
    """LangGraph state schema for one agent run."""

    messages: Required[Annotated[Sequence[BaseMessage], add_messages]]
    user_preferences: dict[str, Any] | None
    page_context: dict[str, Any] | None
    # When set, replaces the chat system prompt for this run (e.g. the daily-brief
    # research pass reuses this graph with a research-specific prompt).
    system_prompt_override: str | None


# =============================================================================
# Tool Definitions
# =============================================================================


@tool
async def get_standings(competition: str, season: int | None = None) -> str:
    """Get current league standings/table.

    Args:
        competition: League name (premier_league, la_liga, bundesliga, serie_a, ligue_1, champions_league)
        season: Optional season year (e.g., 2025). Defaults to current.
    """
    return json.dumps(await football_api.get_standings(competition, season, is_stale_ok=True))


@tool
async def get_fixtures(
    competition: str,
    status: Literal["SCHEDULED", "LIVE", "FINISHED"],
    matchday: int | None = None,
    limit: int = 10,
) -> str:
    """Get fixtures/matches for a competition.

    Args:
        competition: League name
        status: SCHEDULED (next matches, soonest first), LIVE, or FINISHED (latest first)
        matchday: Optional matchday number
        limit: Max results (default 10)
    """
    return json.dumps(await football_api.get_fixtures(competition, matchday, status, limit))


@tool
async def get_top_scorers(competition: str, season: int | None = None, limit: int = 10) -> str:
    """Get top scorers for a competition.

    Args:
        competition: League name
        season: Optional season year
        limit: Max results (default 10)
    """
    return json.dumps(await football_api.get_top_scorers(competition, season, limit))


@tool
async def get_team_info(team_id: int) -> str:
    """Get team details including squad and coach.

    Args:
        team_id: Team ID (use search_team to find IDs)
    """
    return json.dumps(await football_api.get_team_info(team_id))


@tool
async def search_team(name: str) -> str:
    """Search for a team by name to get their ID. Covers this season's top-5 league and
    Champions League clubs.

    Args:
        name: The one most distinctive word of the club's official name: "Bayern" not
            "Bayern Munich", "Inter" not "Inter Milan", "Tottenham" not "Spurs"
    """
    return json.dumps(await football_api.search_teams(name))


@tool
async def get_head_to_head(team1_id: int, team2_id: int, limit: int = 10) -> str:
    """Get the recent head-to-head record between two teams that meet this season.

    Args:
        team1_id: First team ID
        team2_id: Second team ID
        limit: Max matches (default 10)
    """
    return json.dumps(await football_api.get_head_to_head(team1_id, team2_id, limit))


@tool
async def get_club_matches(team_id: int, limit: int = 5) -> str:
    """Get a club's latest results (oldest first) and up to 5 next matches, in its league and the
    Champions League only. For a match being played now, use get_fixtures with LIVE.

    Args:
        team_id: Team ID (use search_team to find IDs)
        limit: Max past results (default 5)
    """
    matches = await football_api.get_team_matches(team_id, limit)
    return json.dumps(
        {
            "stale": matches["stale"],
            "results": matches["matches"],
            "next_league_or_champions_league_matches": matches["upcoming"],
            "tell_the_user": "Cup ties aren't covered, so one may come before the next match here.",
        }
    )


@tool
async def get_premier_league_player(name: str) -> str:
    """Get a Premier League player's injury or suspension status, and this season's league starts,
    minutes, goals, assists and cards. Official Fantasy Premier League data, which counts some
    assists that other sources don't.

    Args:
        name: Player name, or part of it
    """
    players = await fpl_api.find_players(name)
    if not players:
        return json.dumps(
            {
                "players": [],
                "same_surname": await fpl_api.find_players(name.split()[-1]),
                "next_step": "If someone in same_surname is clearly them (Matty for Matthew), use "
                "that. Otherwise they probably left the Premier League: call lookup_wikipedia with "
                "their full name for their club now. Its goals cover their whole time at a club; "
                "for one season use get_top_scorers for that league, or search_web_general.",
            }
        )
    return json.dumps(players)


@tool
async def get_premier_league_absences(club: str) -> str:
    """List a Premier League club's injured, doubtful and suspended players, with expected return
    dates. Official Fantasy Premier League data.

    Args:
        club: Short club name, e.g. "Man Utd", "Man City", "Spurs", "Nott'm Forest"
    """
    return json.dumps(await fpl_api.get_absences(club))


@tool
async def get_news(
    source: str | None = None,
    competition: str | None = None,
    search_term: str | None = None,
    limit: int = 10,
) -> str:
    """Get latest soccer news.

    Args:
        source: bbc, espn, guardian, or skysports (optional)
        competition: Filter by league (optional)
        search_term: Search keyword (optional)
        limit: Max articles (default 10)
    """
    return json.dumps(await news.get_news(source, competition, search_term, limit))


@tool
async def get_transfer_news(team: str | None = None, limit: int = 10) -> str:
    """Get transfer news and rumors.

    Args:
        team: Filter by team name (optional)
        limit: Max articles (default 10)
    """
    return json.dumps(await news.get_transfer_news(team, limit))


@tool
async def get_match_reports(
    team: str | None = None, competition: str | None = None, limit: int = 5
) -> str:
    """Get match reports and post-match analysis.

    Args:
        team: Filter by team (optional)
        competition: Filter by league (optional)
        limit: Max reports (default 5)
    """
    return json.dumps(await news.get_match_reports(team, competition, limit))


@tool
async def get_match_detail(match_id: int) -> str:
    """Get a match: status, score (shootout kicks separate), referee, each team's
    form before kickoff and current table position, and recent head-to-head.

    Args:
        match_id: Match ID (from get_fixtures or the app's match drawer).
    """
    return json.dumps(await football_api.get_match(match_id))


@tool
async def search_web_general(query: str, limit: int = 5) -> str:
    """Search the open web (DuckDuckGo) for anything the football tools don't cover.

    Use for: injuries outside the Premier League, press conferences, women's football, MLS, Conference League,
    lower-league results, breaking news, manager quotes, anything outside Football-Data's
    catalogue. Always cite the resulting URLs in your reply.

    Args:
        query: Plain-text search query.
        limit: Max results (1-10, default 5).
    """
    return json.dumps(await web_search.search_web(query, limit))


@tool
async def lookup_wikipedia(topic: str) -> str:
    """Look up a topic on Wikipedia: its fact box and introduction.

    Use for: a player's current club and career, a club's manager, history, biographies, rule
    explanations, all-time records. Cite the returned URL. If it isn't the page you meant, look up
    one of other_matches.

    Args:
        topic: Full name or title (e.g. "Arne Slot", "Real Madrid CF"), not a question.
    """
    return json.dumps(await wiki.lookup_wikipedia(topic))


@tool
async def no_lookup_needed() -> str:
    """Only for greetings, thanks, and questions about you or this app. Never for a question
    about football, even if you are sure of the answer.
    """
    return "Reply without stating any football fact. If the reply needs one, look it up first."


TOOLS = [
    get_standings,
    get_fixtures,
    get_top_scorers,
    get_team_info,
    search_team,
    get_head_to_head,
    get_match_detail,
    get_club_matches,
    get_premier_league_player,
    get_premier_league_absences,
    get_news,
    get_transfer_news,
    get_match_reports,
    search_web_general,
    lookup_wikipedia,
    no_lookup_needed,
]


# =============================================================================
# Agent Node
# =============================================================================


@cache
def _get_bound_model(tool_choice: Literal["auto", "required"]) -> Any:
    """Build each tool-bound chat model once per process. Reused across all turns."""
    return get_chat_model().bind_tools(TOOLS, tool_choice=tool_choice)


def _count_tool_turns(messages: Sequence[BaseMessage]) -> int:
    return sum(1 for m in messages if isinstance(m, AIMessage) and getattr(m, "tool_calls", None))


async def agent_node(state: AgentState) -> dict[str, Any]:
    """One agent turn: call the model and return the response.

    Tool execution is handled by the ToolNode in graph.py; routing back here
    is the conditional edge's job. When the per-turn tool budget is hit, this
    node falls back to a tools-disabled model call so the user always gets a
    final text answer instead of a dangling tool_call.
    """
    messages = list(state.get("messages", []))
    user_preferences = state.get("user_preferences", {})
    page_context = state.get("page_context", {})
    system_prompt = state.get("system_prompt_override") or get_soccer_system_prompt(
        user_preferences, page_context
    )

    if _count_tool_turns(messages) >= MAX_TOOL_ITERATIONS:
        logger.warning("Tool iteration budget hit (%d) — forcing final answer", MAX_TOOL_ITERATIONS)
        budget_prompt = (
            system_prompt
            + "\n\nTool budget exhausted. Answer the user concisely with the information "
            "you already have; do not call any more tools."
        )
        response = await get_chat_model().ainvoke(
            [{"role": "system", "content": budget_prompt}, *messages]
        )
        return {"messages": [response]}

    # A new question must start with a tool, or the model answers from its outdated memory.
    tool_choice = "required" if isinstance(messages[-1], HumanMessage) else "auto"
    response = await _get_bound_model(tool_choice).ainvoke(
        [{"role": "system", "content": system_prompt}, *messages]
    )
    return {"messages": [response]}


def should_use_tools(state: AgentState) -> str:
    """Conditional edge: route to ToolNode if the latest AIMessage has tool_calls."""
    last = state["messages"][-1] if state.get("messages") else None
    if isinstance(last, AIMessage) and getattr(last, "tool_calls", None):
        return "tools"
    return END
