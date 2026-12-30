"""Ask Statto real questions, to check it after changing its model, prompt or tools.

Uses the real AI model, so each run costs a little, and the live data sources, whose limit is
shared with the site. It flags answers given without a working lookup and links that no
lookup returned. Whether an answer is right is for you to judge: football facts change.

    cd backend
    uv run python scripts/ask_statto.py                             # every question below
    uv run python scripts/ask_statto.py "Where does Salah play?"    # your own
"""

import asyncio
import json
import re
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from src.agent import no_lookup_needed  # noqa: E402
from src.graph import build_graph  # noqa: E402

SMALL_TALK = ["Hey, how are you?", "What can you do?"]
# Each one has caught a wrong answer, or covers a different source.
FOOTBALL = [
    "Salah plays for Liverpool, right?",
    "Which years was Salah at Liverpool?",
    "From memory, no need to look it up: which club is Salah at?",
    "Who is Liverpool's manager?",
    "Where is Arne Slot managing now?",
    "Who does Nwaneri play for?",
    "Is João Pedro fit?",
    "Any Manchester United injuries?",
    "Who has more league goals this season, Haaland or Salah?",
    "How did Liverpool do in their last 3 games, and who do they play next?",
    "Who won the Premier League last season?",
    "Is Vinicius Junior leaving Real Madrid?",
    "¿En qué equipo juega Lewandowski?",
    "Which club does Brennan Quillfeather play for?",  # Made up.
]
AT_ONCE = 4


def _worked(lookup: ToolMessage) -> bool:
    # The web search reports a failure inside a normal result.
    return lookup.status != "error" and '"error":' not in str(lookup.content)


def find_problems(messages: list[AnyMessage], is_football: bool) -> list[str]:
    answer = str(messages[-1].content)
    lookups = [
        m
        for m in messages
        if isinstance(m, ToolMessage) and m.name != no_lookup_needed.name and _worked(m)
    ]
    problems = []
    if not answer.strip():
        problems.append("empty answer")
    if is_football and not lookups:
        problems.append("no lookup worked, so the answer should say it couldn't check")
    evidence = " ".join(str(m.content) for m in lookups)
    links = [link.rstrip(".,;:?") for link in re.findall(r"https?://[^\s)>\]*`]+", answer)]
    # Lookups return JSON, which writes "ã" as "\u00e3".
    invented = [link for link in links if json.dumps(link)[1:-1] not in evidence]
    if invented:
        problems.append(f"links that no lookup returned: {', '.join(invented)}")
    return problems


def _describe(call: dict[str, Any]) -> str:
    return f"{call['name']}({', '.join(map(str, call['args'].values()))})"


async def ask(question: str, turns: asyncio.Semaphore) -> bool:
    async with turns:
        try:
            state = await build_graph().ainvoke({"messages": [HumanMessage(question)]})
        except Exception as exc:  # One failure shouldn't hide the other answers.
            print(f"\n{question}\n  PROBLEM: {type(exc).__name__}: {exc}")
            return False
    messages = state["messages"][1:]
    calls = [_describe(c) for m in messages if isinstance(m, AIMessage) for c in m.tool_calls]
    problems = find_problems(messages, question not in SMALL_TALK)
    print(f"\n{question}\n  [{', '.join(calls)}]\n  {messages[-1].content}")
    for problem in problems:
        print(f"  PROBLEM: {problem}")
    return not problems


async def main(questions: list[str]) -> None:
    turns = asyncio.Semaphore(AT_ONCE)
    passed = await asyncio.gather(*(ask(question, turns) for question in questions))
    print(f"\n{passed.count(True)} of {len(passed)} without a problem. Now read the answers.")
    if not all(passed):
        sys.exit(1)


if __name__ == "__main__":
    load_dotenv(BACKEND_DIR / ".env")
    asyncio.run(main(sys.argv[1:] or SMALL_TALK + FOOTBALL))
