"""LangGraph Workflow.

Two-node graph: an agent node that calls the model, and a ToolNode that
runs whatever tools the latest AIMessage requested. A conditional edge
routes back and forth until the model stops requesting tools.

           ┌──────► tools ──────┐
   start ─▶│                    │
           └──────  agent  ◄────┘
                     │
                  (no tool_calls)
                     ▼
                    END
"""

from __future__ import annotations

import logging
from typing import Any

import httpx
from langgraph.graph import END, StateGraph
from langgraph.prebuilt import ToolNode
from langgraph.prebuilt.tool_node import ToolInvocationError

from src.agent import TOOLS, AgentState, agent_node, should_use_tools
from src.tools.football_api import FootballAPIError, SearchUnavailableError
from src.tools.fpl_api import FPLUnavailableError
from src.tools.news import NewsUnavailableError

logger = logging.getLogger(__name__)


def tool_error_message(e: Exception) -> str:
    if isinstance(e, ToolInvocationError):
        return e.message
    if isinstance(e, ValueError):
        logger.warning("Tool call rejected: %s", e, exc_info=True)
        return (
            f"Tool failed: {e}. Fix the arguments and retry, try another tool, or say this data "
            "is unavailable; never answer from memory."
        )
    if isinstance(
        e,
        FootballAPIError
        | SearchUnavailableError
        | FPLUnavailableError
        | NewsUnavailableError
        | httpx.HTTPError,
    ):
        logger.warning("Tool call failed: %s", e)
        detail = e.message if isinstance(e, FootballAPIError) else "the data source failed"
    else:
        logger.error("Tool call crashed: %s", e, exc_info=True)
        detail = "an internal error"
    return (
        f"Tool failed: {detail}. Say this data is unavailable right now, and never fill the gap "
        "from memory: not even what is likely, usual or how the season normally runs. "
        "You can still use what other tools returned."
    )


def build_graph() -> Any:
    """Build and compile the Statto LangGraph workflow."""
    graph = StateGraph(AgentState)
    graph.add_node("agent", agent_node)
    graph.add_node("tools", ToolNode(TOOLS, handle_tool_errors=tool_error_message))
    graph.set_entry_point("agent")
    graph.add_conditional_edges("agent", should_use_tools, {"tools": "tools", END: END})
    graph.add_edge("tools", "agent")
    return graph.compile()
