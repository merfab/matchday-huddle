import asyncio
import json
import os
import sys
import unittest
from unittest.mock import AsyncMock, patch

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

# Imported as `src.*` (not `backend.src.*`) so the patches hit the modules graph.py uses.
from src import agent  # noqa: E402
from src.graph import build_graph  # noqa: E402
from src.tools import football_api  # noqa: E402
from src.tools.football_api import FootballAPIError  # noqa: E402
from src.tools.fpl_api import FPLUnavailableError  # noqa: E402
from src.tools.news import NewsUnavailableError  # noqa: E402

RATE_LIMITED = FootballAPIError(429, "Football API rate limit reached. Please retry shortly.")


class ToolErrorTests(unittest.IsolatedAsyncioTestCase):
    async def _run(self, side_effect: Exception) -> list:
        model = AsyncMock()
        model.ainvoke = AsyncMock(
            side_effect=[
                AIMessage(
                    content="",
                    tool_calls=[
                        {"name": "get_standings", "id": "1", "args": {"competition": "bundesliga"}}
                    ],
                ),
                AIMessage(content="The Bundesliga table is unavailable right now."),
            ]
        )
        with (
            patch.object(agent, "_get_bound_model", return_value=model),
            patch.object(football_api, "get_standings", AsyncMock(side_effect=side_effect)),
            self.assertLogs("src.graph") as logs,
        ):
            result = await build_graph().ainvoke({"messages": [HumanMessage(content="Table?")]})
        self.logs = logs.output
        return result["messages"]

    async def test_a_failed_lookup_goes_back_to_the_model_instead_of_aborting(self) -> None:
        messages = await self._run(RATE_LIMITED)

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertEqual(tool_msg.status, "error")
        self.assertIn("rate limit reached", tool_msg.content)
        self.assertIn("never fill the gap from memory", tool_msg.content)
        self.assertEqual(messages[-1].content, "The Bundesliga table is unavailable right now.")

    async def test_bad_arguments_ask_the_model_to_fix_and_retry(self) -> None:
        messages = await self._run(ValueError("Unknown competition: epl"))

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertIn("Unknown competition: epl", tool_msg.content)
        self.assertIn("Fix the arguments and retry", tool_msg.content)

    async def test_standings_accept_a_saved_copy(self) -> None:
        standings = AsyncMock(return_value={})
        with patch.object(football_api, "get_standings", standings):
            await agent.get_standings.ainvoke({"competition": "bundesliga"})
        self.assertTrue(standings.call_args.kwargs["is_stale_ok"])

    async def test_team_search_uses_the_sites_own_index(self) -> None:
        with patch.object(football_api, "search_teams", AsyncMock(return_value=[{"id": 57}])):
            result = await agent.search_team.ainvoke({"name": "arsenal"})
        self.assertEqual(json.loads(result), [{"id": 57}])

    async def test_an_unloaded_team_search_is_an_outage_not_a_crash(self) -> None:
        messages = await self._run(football_api.SearchUnavailableError("nothing loaded"))

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertIn("the data source failed", tool_msg.content)

    async def test_fpl_being_down_is_an_outage_not_a_crash(self) -> None:
        messages = await self._run(FPLUnavailableError("FPL API error 503."))

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertIn("the data source failed", tool_msg.content)

    async def test_news_feeds_being_down_is_an_outage_not_a_crash(self) -> None:
        messages = await self._run(NewsUnavailableError("No news feed could be read."))

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertIn("the data source failed", tool_msg.content)

    def test_the_model_must_say_which_fixtures_it_wants(self) -> None:
        schema = agent.get_fixtures.tool_call_schema.model_json_schema()
        self.assertIn("status", schema["required"])

    async def test_cancelling_the_request_mid_lookup_is_not_swallowed(self) -> None:
        model = AsyncMock()
        model.ainvoke = AsyncMock(
            return_value=AIMessage(
                content="",
                tool_calls=[{"name": "get_standings", "id": "1", "args": {"competition": "pl"}}],
            )
        )
        started = asyncio.Event()

        async def hang(*_args, **_kwargs):
            started.set()
            await asyncio.Event().wait()

        with (
            patch.object(agent, "_get_bound_model", return_value=model),
            patch.object(football_api, "get_standings", hang),
        ):
            run = asyncio.create_task(
                build_graph().ainvoke({"messages": [HumanMessage(content="Table?")]})
            )
            await asyncio.wait_for(started.wait(), 5)
            run.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await asyncio.wait_for(run, 5)

    async def test_an_unexpected_crash_hides_internals_and_logs_the_traceback(self) -> None:
        messages = await self._run(KeyError("secret_internal_field"))

        tool_msg = next(m for m in messages if isinstance(m, ToolMessage))
        self.assertEqual(tool_msg.status, "error")
        self.assertIn("an internal error", tool_msg.content)
        self.assertNotIn("secret_internal_field", tool_msg.content)
        self.assertTrue(any("ERROR:src.graph:Tool call crashed" in line for line in self.logs))
