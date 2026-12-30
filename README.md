# Matchday Huddle

A live football app with an AI agent, Statto, that looks things up before it answers.

**[Try it live](https://www.matchdayhuddle.com)** · [Architecture](./docs/ARCHITECTURE.md) · [Changelog](./CHANGELOG.md)

![Statto answering a question about Mohamed Salah and João Pedro next to live Premier League scores](./docs/statto.jpg)

## The problem

Ask a language model where a footballer plays and it answers from training data, confidently, even when the player has moved. An early version of Statto did this: it said Salah was at Liverpool months after he had left.

Telling the model to check wasn't enough, so the code now makes it check.

## How Statto works

```mermaid
flowchart LR
  Q([Question]) --> A["Agent<br/>Kimi"]
  A -- "first step must be a tool call" --> T["Tools<br/>scores · stats · injuries<br/>news · web · Wikipedia"]
  T -- "results, or a labelled error" --> A
  A -- "enough evidence, or 8 rounds used" --> R([Streamed answer])
```

- **Lookup first.** Every new question must start with a tool call (`tool_choice="required"`). Small talk has its own no-op tool, so greetings stay quick.
- **Failures are contained.** A failed lookup goes back to the model as a labelled error, so it can retry, use another source or say the data is unavailable. One rate limit doesn't sink the whole answer.
- **Cost is bounded.** At most 8 tool rounds per question, then a final answer with tools switched off. Chat is also rate limited per visitor and in total.
- **Tested against the real model.** [`ask_statto.py`](./backend/scripts/ask_statto.py) asks questions that have caught wrong answers before, plus a made-up player. It flags answers with no working lookup and links that no source returned.

The code: [`agent.py`](./backend/src/agent.py) (agent and 15 data tools), [`graph.py`](./backend/src/graph.py) (LangGraph workflow and error handling), [`prompts.py`](./backend/src/prompts.py).

The same agent also researches a [daily news brief](./backend/src/daily_brief.py). Claude writes it from those notes and verified fixtures, with Kimi as the fallback writer.

## What I learned

- **A prompt is a request; code can insist.** The rule "don't answer from memory" was ignored until the first tool call became mandatory.
- **Looking up isn't enough if you look in the wrong place.** Forced to check on Salah, the model looked up Liverpool. It now has to search for the person, not the club it remembers.
- **Passing tests don't mean good answers.** Unit tests use a fake model and passed while Statto was wrong. That's why the real-model check exists.
- **What this can't promise.** The model can still misread a source, and a source can be wrong. Answers from the web and Wikipedia link to their sources so people can check.

## Stack

| Part | Built with |
|---|---|
| AI | LangGraph, LangChain, Kimi (Moonshot), Claude |
| Backend | Python 3.12, FastAPI, SQLite, server-sent events |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| Quality | pytest, Vitest, Playwright, Ruff, mypy, ESLint, GitHub Actions |
| Production | Render, Vercel, Sentry |

## Run it

You need [uv](https://docs.astral.sh/uv/), Node.js 24 and npm.

```bash
npm ci
npm ci --prefix frontend
uv sync --project backend
```

Create `backend/.env` with your own keys:

```bash
FOOTBALL_DATA_API_KEY=your_key   # free at football-data.org
MOONSHOT_API_KEY=your_key        # only for the chat
```

Don't copy `backend/.env.example`: it lists every setting with production values. Then start both servers:

```bash
make dev
```

Open [localhost:3000](http://localhost:3000). The API docs are at [localhost:8000/docs](http://localhost:8000/docs).

## Test it

None of these need keys:

```bash
make lint typecheck test
cd frontend && npx playwright install chromium && npm run test:e2e
```

To question the real model, which needs both keys and costs a little:

```bash
cd backend && uv run python scripts/ask_statto.py
```

## About this repository

This is a public copy of the code behind the live site. Development and deployment happen in a private repository, so the commits here introduce the finished code one part at a time.

© Mehari Tesfay. All rights reserved.
