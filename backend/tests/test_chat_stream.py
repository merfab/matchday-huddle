"""Tests for /chat/stream — the SSE wire protocol the frontend depends on."""

from __future__ import annotations

import json
import os
import sys
import unittest
from typing import Any

# Ensure backend/ is on sys.path so app.py resolves `from src.x import y` imports.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)
os.chdir(_BACKEND_DIR)

from fastapi.testclient import TestClient


async def _event_stream(events: list[dict[str, Any]]):
    for e in events:
        yield e


class _ContentChunk:
    """Stand-in for the chunk objects LangChain passes in on_chat_model_stream events."""

    def __init__(self, content: str) -> None:
        self.content = content


class _MockGraph:
    """Mimics the surface area of a compiled LangGraph that astream_events uses."""

    def __init__(self, events: list[dict[str, Any]]) -> None:
        self._events = events
        self.captured_state: dict[str, Any] | None = None

    def astream_events(self, state: dict[str, Any], version: str = "v2"):
        self.captured_state = state
        return _event_stream(self._events)


def _parse_sse(body: str) -> list[dict[str, Any]]:
    """Pull the JSON payload out of each `data: ...` line."""
    events: list[dict[str, Any]] = []
    for chunk in body.split("\n\n"):
        for line in chunk.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    events.append(json.loads(payload))
    return events


class ChatStreamTests(unittest.TestCase):
    def setUp(self) -> None:
        import backend.app as app_module

        self.app_module = app_module
        self.client = TestClient(app_module.app, raise_server_exceptions=False)
        self._original_graph = app_module.agent_graph

    def tearDown(self) -> None:
        self.app_module.agent_graph = self._original_graph

    def test_503_when_graph_not_ready(self) -> None:
        self.app_module.agent_graph = None
        resp = self.client.post(
            "/chat/stream", json={"messages": [{"role": "user", "content": "Hi"}]}
        )
        self.assertEqual(resp.status_code, 503)

    def test_emits_status_delta_done_sequence(self) -> None:
        graph = _MockGraph(
            [
                {"event": "on_tool_start", "name": "no_lookup_needed"},
                {"event": "on_tool_start", "name": "get_standings"},
                {"event": "on_chat_model_stream", "data": {"chunk": _ContentChunk("Liverpool ")}},
                {"event": "on_chat_model_stream", "data": {"chunk": _ContentChunk("top.")}},
            ]
        )
        self.app_module.agent_graph = graph

        with self.client.stream(
            "POST",
            "/chat/stream",
            json={"messages": [{"role": "user", "content": "Top of EPL?"}]},
        ) as resp:
            self.assertEqual(resp.status_code, 200)
            body = "".join(resp.iter_text())

        events = _parse_sse(body)
        types = [e["type"] for e in events]
        self.assertEqual(types, ["status", "delta", "delta", "done"])
        # 4A: status event carries the tool name so the frontend can show
        # "Searching the web…" vs "Pulling latest headlines…" etc.
        status = next(e for e in events if e["type"] == "status")
        self.assertEqual(status["tool"], "get_standings")
        deltas = [e["content"] for e in events if e["type"] == "delta"]
        self.assertEqual(deltas, ["Liverpool ", "top."])

    def test_model_failure_reaches_the_user_as_a_fixed_error(self) -> None:
        from unittest.mock import AsyncMock, patch

        from src import agent
        from src.graph import build_graph

        model = AsyncMock()
        model.ainvoke = AsyncMock(side_effect=RuntimeError("kimi 401 invalid key"))
        self.app_module.agent_graph = build_graph()
        with patch.object(agent, "_get_bound_model", return_value=model), self.assertLogs():
            with self.client.stream(
                "POST", "/chat/stream", json={"messages": [{"role": "user", "content": "Hi"}]}
            ) as resp:
                body = "".join(resp.iter_text())

        self.assertEqual(
            _parse_sse(body), [{"type": "error", "message": self.app_module._CHAT_UNAVAILABLE}]
        )

    def test_an_empty_answer_is_an_error_not_a_blank_reply(self) -> None:
        self.app_module.agent_graph = _MockGraph([{"event": "on_tool_start", "name": "get_news"}])
        with self.assertLogs("backend.app", "ERROR"):
            with self.client.stream(
                "POST", "/chat/stream", json={"messages": [{"role": "user", "content": "Hi"}]}
            ) as resp:
                body = "".join(resp.iter_text())
        self.assertEqual([e["type"] for e in _parse_sse(body)], ["status", "error"])

    def test_a_blank_question_is_refused(self) -> None:
        self.app_module.agent_graph = _MockGraph([])
        history = [{"role": "user", "content": "Q"}, {"role": "assistant", "content": "A"}]
        for messages in ([], history):
            resp = self.client.post(
                "/chat/stream", json={"messages": [*messages, {"role": "user", "content": " "}]}
            )
            self.assertEqual(resp.status_code, 422)

    def test_failure_mid_stream_sends_a_fixed_error(self) -> None:
        class _FailingGraph:
            async def _events(self):
                yield {"event": "on_chat_model_stream", "data": {"chunk": _ContentChunk("Hi")}}
                raise RuntimeError("401 invalid x-api-key req_123")

            def astream_events(self, state, version="v2"):
                return self._events()

        self.app_module.agent_graph = _FailingGraph()
        with self.assertLogs("backend.app", "WARNING") as logs:
            with self.client.stream(
                "POST", "/chat/stream", json={"messages": [{"role": "user", "content": "Hi"}]}
            ) as resp:
                body = "".join(resp.iter_text())

        events = _parse_sse(body)
        self.assertEqual(
            events[-1], {"type": "error", "message": self.app_module._CHAT_UNAVAILABLE}
        )
        self.assertNotIn("x-api-key", body)
        self.assertIn("invalid x-api-key", "\n".join(logs.output))
        errors = [r for r in logs.records if r.levelname == "ERROR"]
        self.assertEqual([r.getMessage() for r in errors], ["Chat failed: RuntimeError"])
        self.assertIsNone(errors[0].exc_info, "errors go to Sentry; this one can quote the visitor")

    def test_page_context_flows_into_graph_state(self) -> None:
        graph = _MockGraph([])
        self.app_module.agent_graph = graph

        with self.client.stream(
            "POST",
            "/chat/stream",
            json={
                "messages": [{"role": "user", "content": "How are they doing?"}],
                "context": {"team": "Liverpool", "page": "club profile"},
            },
        ) as resp:
            # drain the stream so the handler actually runs
            list(resp.iter_text())

        self.assertIsNotNone(graph.captured_state)
        self.assertEqual(
            graph.captured_state["page_context"],
            {"team": "Liverpool", "page": "club profile"},
        )

    def test_unknown_context_keys_are_silently_dropped(self) -> None:
        """PageContext model uses extra='ignore' — unknown fields shouldn't 422."""
        graph = _MockGraph([])
        self.app_module.agent_graph = graph

        with self.client.stream(
            "POST",
            "/chat/stream",
            json={
                "messages": [{"role": "user", "content": "Hi"}],
                "context": {"team": "Liverpool", "totally_new_field": "future-proof"},
            },
        ) as resp:
            self.assertEqual(resp.status_code, 200)
            list(resp.iter_text())

        self.assertEqual(graph.captured_state["page_context"], {"team": "Liverpool"})


class ChatRateLimitTests(unittest.TestCase):
    """Default limits: 20 a minute per visitor, 100 a minute for everyone together."""

    def setUp(self) -> None:
        import backend.app as app_module

        self.client = TestClient(app_module.app, raise_server_exceptions=False)
        self.addCleanup(setattr, app_module, "agent_graph", app_module.agent_graph)
        app_module.agent_graph = _MockGraph([])
        app_module.limiter.reset()
        self.addCleanup(app_module.limiter.reset)

    def _post(self, ip: str | None = None, **headers: str):
        if ip:
            headers["cf-connecting-ip"] = ip
        body = {"messages": [{"role": "user", "content": "Hi"}]}
        return self.client.post("/chat/stream", json=body, headers=headers)

    def _ask(self, times: int, ip: str | None = None) -> list[int]:
        return [self._post(ip).status_code for _ in range(times)]

    def test_one_busy_visitor_does_not_block_another(self) -> None:
        self.assertEqual(self._ask(21, "203.0.113.1"), [200] * 20 + [429])
        self.assertEqual(self._ask(1, "203.0.113.2"), [200])

    def test_changing_x_forwarded_for_does_not_reset_the_limit(self) -> None:
        self._ask(20, "203.0.113.1")
        resp = self._post("203.0.113.1", **{"x-forwarded-for": "198.51.100.9"})
        self.assertEqual(resp.status_code, 429)

    def test_ipv6_addresses_in_one_network_share_a_limit(self) -> None:
        self._ask(20, "2001:db8:0:1::1")
        self.assertEqual(self._ask(1, "2001:db8:0:1:ffff::2"), [429])
        self.assertEqual(self._ask(1, "2001:db8:0:2::1"), [200])

    def test_missing_or_malformed_address_falls_back_to_the_connection(self) -> None:
        self.assertEqual(self._ask(10) + self._ask(10, "junk"), [200] * 20)
        self.assertEqual(self._ask(1), [429])

    def test_total_limit_ignores_attempts_already_blocked_per_visitor(self) -> None:
        self._ask(60, "203.0.113.1")
        for i in range(2, 6):
            self.assertEqual(self._ask(20, f"203.0.113.{i}"), [200] * 20)
        self.assertEqual(self._ask(1, "203.0.113.6"), [429])

    def test_the_error_is_one_the_chat_can_show(self) -> None:
        self._ask(20)
        self.assertIn("Try again in a minute", self._post().json()["detail"])


class ChatSizeLimitTests(unittest.TestCase):
    """Direct API callers can't send prompts the chat box never would."""

    def setUp(self) -> None:
        import backend.app as app_module

        self.app = app_module
        self.client = TestClient(app_module.app, raise_server_exceptions=False)
        self.addCleanup(setattr, app_module, "agent_graph", app_module.agent_graph)
        self.graph = app_module.agent_graph = _MockGraph([])
        app_module.limiter.reset()
        self.addCleanup(app_module.limiter.reset)

    def _send(self, *messages: tuple[str, str], context: dict | None = None):
        body = {"messages": [{"role": r, "content": c} for r, c in messages], "context": context}
        return self.client.post("/chat/stream", json=body)

    def _reached_the_model(self) -> list[str]:
        assert self.graph.captured_state is not None
        return [m.content for m in self.graph.captured_state["messages"]]

    def test_question_length_limit(self) -> None:
        limit = self.app._CHAT_MAX_QUESTION_CHARS
        self.assertEqual(self._send(("user", "x" * (limit + 1))).status_code, 422)
        self.assertIsNone(self.graph.captured_state)
        self.assertEqual(self._send(("user", "x" * limit)).status_code, 200)

    def test_last_message_must_be_a_question(self) -> None:
        self.assertEqual(self._send().status_code, 422)
        self.assertEqual(self._send(("user", "Hi"), ("assistant", "x" * 99_999)).status_code, 422)

    def test_oversized_history_is_trimmed_oldest_first(self) -> None:
        half = self.app._CHAT_MAX_HISTORY_CHARS // 2
        resp = self._send(
            ("user", "oldest"),
            ("assistant", "a" * half),
            ("user", "recent"),
            ("assistant", "b" * half),
            ("user", "now"),
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(self._reached_the_model(), ["recent", "b" * half, "now"])

    def test_a_stopped_empty_reply_is_dropped(self) -> None:
        self._send(("user", "first"), ("assistant", ""), ("user", "second"))
        self.assertEqual(self._reached_the_model(), ["first", "second"])

    def test_message_count_is_trimmed(self) -> None:
        self._send(*[("user", str(i)) for i in range(50)])
        self.assertEqual(self._reached_the_model(), [str(i) for i in range(30, 50)])

    def test_page_context_length_limit(self) -> None:
        for field in ("page", "league", "team", "player"):
            resp = self._send(("user", "Hi"), context={field: "x" * 201})
            self.assertEqual(resp.status_code, 422, field)
        self.assertIsNone(self.graph.captured_state)
        self.assertEqual(self._send(("user", "Hi"), context={"team": "x" * 200}).status_code, 200)
