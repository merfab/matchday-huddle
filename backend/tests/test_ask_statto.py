"""ask_statto.py, with a fake graph in place of the real model."""

import asyncio
import json

import pytest
from langchain_core.messages import AIMessage, ToolMessage

from scripts import ask_statto


def _lookup(content: str, name: str = "lookup_wikipedia", **kwargs) -> ToolMessage:
    return ToolMessage(content, name=name, tool_call_id="1", **kwargs)


WIKI = _lookup(json.dumps({"url": "https://a.org/João"}))
FAILED = _lookup("Tool failed: rate limited", status="error")
FAILED_SEARCH = _lookup('{"results": [], "error": "timed out"}', name="search_web_general")
NO_LOOKUP = _lookup("ok", name="no_lookup_needed")
GREETING = ask_statto.SMALL_TALK[0]


@pytest.fixture
def run(monkeypatch, capsys):
    """Runs the script with these outcomes, one per question; returns exit code and output."""

    def start(outcomes: dict) -> tuple[int, str]:
        class Graph:
            async def ainvoke(self, state):
                outcome = outcomes[state["messages"][0].content]
                if isinstance(outcome, Exception):
                    raise outcome
                *lookups, answer = outcome
                call = {"name": "a_tool", "args": {"topic": "Salah"}, "id": "1"}
                asked = AIMessage("", tool_calls=[call])
                return {"messages": [*state["messages"], asked, *lookups, AIMessage(answer)]}

        monkeypatch.setattr(ask_statto, "build_graph", Graph)
        try:
            asyncio.run(ask_statto.main(list(outcomes)))
        except SystemExit as exc:
            return exc.code, capsys.readouterr().out
        return 0, capsys.readouterr().out

    return start


@pytest.mark.parametrize(
    ("question", "outcome"),
    [
        ("Salah?", [WIKI, "Trabzonspor. Source: https://a.org/João."]),
        ("Salah?", [FAILED, WIKI, "**https://a.org/João**"]),
        (GREETING, [NO_LOOKUP, "Hi!"]),
    ],
)
def test_a_good_answer_is_shown_with_its_lookups(run, question, outcome):
    code, out = run({question: outcome})
    assert code == 0 and "PROBLEM" not in out and "1 of 1" in out
    assert question in out and "a_tool(Salah)" in out and outcome[-1] in out


@pytest.mark.parametrize(
    ("outcome", "problem"),
    [
        ([NO_LOOKUP, "Liverpool."], "no lookup worked"),
        ([FAILED, "Liverpool."], "no lookup worked"),
        ([FAILED_SEARCH, "Liverpool."], "no lookup worked"),
        ([WIKI, "See https://b.org/Salah"], "no lookup returned: https://b.org/Salah"),
        ([WIKI, " "], "empty answer"),
        (RuntimeError("model down"), "model down"),
    ],
)
def test_one_bad_answer_fails_the_run_without_hiding_the_others(run, outcome, problem):
    code, out = run({"bad": outcome, "good": [WIKI, "Trabzonspor."]})
    assert code == 1 and "1 of 2" in out and "Trabzonspor." in out
    assert out.count("PROBLEM") == 1 and problem in out
