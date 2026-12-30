"""Tests for the agent node, conditional-edge routing, and tool-budget logic.

The tool-execution loop now lives in LangGraph's ToolNode (see graph.py);
this module's agent_node makes a single model call per invocation. Tool
results arriving as ToolMessages in state are appended by ToolNode itself.
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

# Ensure backend/ is on sys.path so `from src.x import y` inside the modules
# under test resolves. conftest.py handles this for pytest, but `python -m
# unittest discover` ignores conftest.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from backend.src import agent  # noqa: E402
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage  # noqa: E402
from langgraph.graph import END  # noqa: E402


def _ai(content: str = "", tool_calls: list[dict] | None = None) -> AIMessage:
    msg = AIMessage(content=content)
    msg.tool_calls = tool_calls or []
    return msg


class LookupToolTests(unittest.IsolatedAsyncioTestCase):
    async def test_tools_pass_their_arguments_to_the_right_lookup(self) -> None:
        for tool, module, function, arguments in [
            (agent.get_premier_league_player, "fpl_api", "find_players", {"name": "Saka"}),
            (agent.get_premier_league_absences, "fpl_api", "get_absences", {"club": "Arsenal"}),
        ]:
            lookup = AsyncMock(return_value=["found"])
            with self.subTest(tool.name), patch.object(getattr(agent, module), function, lookup):
                self.assertEqual(await tool.ainvoke(arguments), '["found"]')
                lookup.assert_awaited_once_with(*arguments.values())

    async def test_an_unknown_name_offers_the_surname_and_other_sources(self) -> None:
        find = AsyncMock(side_effect=lambda name: ["Matty Cash"] if name == "Cash" else [])
        with patch.object(agent.fpl_api, "find_players", find):
            out = json.loads(
                await agent.get_premier_league_player.ainvoke({"name": "Matthew Cash"})
            )
        self.assertEqual((out["players"], out["same_surname"]), ([], ["Matty Cash"]))
        self.assertIn("lookup_wikipedia", out["next_step"])

    async def test_club_matches_say_that_cup_ties_are_missing(self) -> None:
        matches = {"stale": False, "matches": ["won"], "upcoming": ["next"]}
        with patch.object(
            agent.football_api, "get_team_matches", AsyncMock(return_value=matches)
        ) as lookup:
            out = json.loads(await agent.get_club_matches.ainvoke({"team_id": 64, "limit": 3}))
        lookup.assert_awaited_once_with(64, 3)
        self.assertEqual(out["results"], ["won"])
        self.assertEqual(out["next_league_or_champions_league_matches"], ["next"])
        self.assertIn("Cup ties", out["tell_the_user"])


class AgentNodeTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_tool_calls_returns_response_directly(self) -> None:
        model = AsyncMock()
        model.ainvoke = AsyncMock(return_value=_ai("Liverpool top the table."))

        with patch.object(agent, "_get_bound_model", return_value=model):
            out = await agent.agent_node({"messages": [HumanMessage(content="Hi")]})

        self.assertEqual(len(out["messages"]), 1)
        self.assertEqual(out["messages"][0].content, "Liverpool top the table.")
        model.ainvoke.assert_awaited_once()

    async def test_every_question_starts_with_a_lookup_even_after_earlier_answers(self) -> None:
        model = AsyncMock()
        model.ainvoke = AsyncMock(return_value=_ai("ok"))
        question = [HumanMessage(content="Q1"), _ai("A1"), HumanMessage(content="Q2")]
        looked_up = [*question, _ai(tool_calls=[{"name": "x", "id": "1", "args": {}}])]
        looked_up.append(ToolMessage("result", tool_call_id="1"))

        with patch.object(agent, "_get_bound_model", return_value=model) as bound:
            await agent.agent_node({"messages": question})
            await agent.agent_node({"messages": looked_up})

        self.assertEqual([c.args for c in bound.call_args_list], [("required",), ("auto",)])

    async def test_the_required_lookup_reaches_the_model(self) -> None:
        agent._get_bound_model.cache_clear()
        self.addCleanup(agent._get_bound_model.cache_clear)
        with patch.dict(os.environ, {"MOONSHOT_API_KEY": "test"}):
            for choice in ("required", "auto"):
                request = agent._get_bound_model(choice).kwargs
                self.assertEqual(request["tool_choice"], choice)
                names = [t["function"]["name"] for t in request["tools"]]
                self.assertIn("lookup_wikipedia", names)
                self.assertIn("no_lookup_needed", names, "a greeting must not force a real lookup")

    async def test_model_exception_propagates_instead_of_posing_as_a_reply(self) -> None:
        model = AsyncMock()
        model.ainvoke = AsyncMock(side_effect=RuntimeError("kimi rate limited"))

        with patch.object(agent, "_get_bound_model", return_value=model):
            with self.assertRaisesRegex(RuntimeError, "kimi rate limited"):
                await agent.agent_node({"messages": [HumanMessage(content="Hi")]})

    async def test_budget_exhausted_falls_back_to_tools_disabled_model(self) -> None:
        # Construct state with MAX_TOOL_ITERATIONS prior tool-bearing AIMessages.
        budgeted_messages: list = [HumanMessage(content="Q")]
        for i in range(agent.MAX_TOOL_ITERATIONS):
            budgeted_messages.append(_ai(tool_calls=[{"name": "x", "id": str(i), "args": {}}]))

        bound = AsyncMock()
        plain = AsyncMock()
        plain.ainvoke = AsyncMock(return_value=_ai("Final answer with what I have."))

        # The bound (tools-enabled) model must NOT be called when the budget is hit.
        with (
            patch.object(agent, "_get_bound_model", return_value=bound),
            patch.object(agent, "get_chat_model", return_value=plain),
        ):
            out = await agent.agent_node({"messages": budgeted_messages})

        plain.ainvoke.assert_awaited_once()
        bound.ainvoke.assert_not_called()
        self.assertEqual(out["messages"][0].content, "Final answer with what I have.")

    async def test_budget_fallback_failure_propagates(self) -> None:
        budgeted_messages: list = [HumanMessage(content="Q")]
        for i in range(agent.MAX_TOOL_ITERATIONS):
            budgeted_messages.append(_ai(tool_calls=[{"name": "x", "id": str(i), "args": {}}]))
        plain = AsyncMock()
        plain.ainvoke = AsyncMock(side_effect=RuntimeError("kimi timeout"))

        with patch.object(agent, "get_chat_model", return_value=plain):
            with self.assertRaisesRegex(RuntimeError, "kimi timeout"):
                await agent.agent_node({"messages": budgeted_messages})


class ShouldUseToolsTests(unittest.TestCase):
    def test_routes_to_tools_when_last_aimessage_has_tool_calls(self) -> None:
        state = {"messages": [_ai(tool_calls=[{"name": "get_news", "id": "1", "args": {}}])]}
        self.assertEqual(agent.should_use_tools(state), "tools")

    def test_routes_to_end_when_last_message_has_no_tool_calls(self) -> None:
        state = {"messages": [_ai("Final reply.")]}
        self.assertEqual(agent.should_use_tools(state), END)

    def test_routes_to_end_when_last_message_is_not_aimessage(self) -> None:
        state = {"messages": [HumanMessage(content="Hi")]}
        self.assertEqual(agent.should_use_tools(state), END)

    def test_routes_to_end_when_messages_empty(self) -> None:
        self.assertEqual(agent.should_use_tools({"messages": []}), END)
