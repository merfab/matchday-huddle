# Matchday Huddle

[![CI](https://github.com/merfab/matchday-huddle/actions/workflows/ci.yml/badge.svg)](https://github.com/merfab/matchday-huddle/actions/workflows/ci.yml)

Live football scores, tables, news and club data, with an AI agent that answers questions from live sources. Covers the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League.

**[Live site](https://www.matchdayhuddle.com)** · [Architecture](./docs/ARCHITECTURE.md) · [Changelog](./CHANGELOG.md)

![Premier League table and results, with the Statto agent answering a question about recent and upcoming matches](./docs/images/overview.jpg)

## Features

- **Live matches:** scores, results and fixtures for every league, updated without a reload.
- **Leagues, clubs and players:** tables, top scorers, squads, form, head-to-head and season stats, with search and a favorite club.
- **Statto, the AI agent:** answers questions using 15 data tools and streams the reply as it is written.
- **Daily brief:** the day's top stories, researched by the agent, with scores taken from match data.
- **News:** BBC Sport, ESPN, The Guardian and Sky Sports in one feed, filtered by league, transfers or injuries.
- **Fantasy Premier League:** a manager's rank, squad and season history.

| Matches | Club profile |
|---|---|
| ![Matches grouped by day and league](./docs/images/matches.jpg) | ![Club page with league position, form, next match and squad](./docs/images/club.jpg) |

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/architecture-dark.svg">
  <img alt="System architecture: a Next.js frontend and a FastAPI backend, with two AI workflows on a shared data layer" src="./docs/images/architecture-light.svg">
</picture>

The frontend and backend are independent packages that communicate only over HTTP. The API, the agent and the daily brief share one data layer, which keeps source access and failure handling in one place.

### Agent

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/agent-dark.svg">
  <img alt="Agent loop: the agent node calls tools through a tool node until it can answer" src="./docs/images/agent-light.svg">
</picture>

Statto is a two-node LangGraph workflow. The model chooses the tools; the code enforces the limits.

## Design

| Concern | Approach |
|---|---|
| **Grounded answers** | Every new question must begin with a tool call. Statto is instructed to link its news, web and Wikipedia sources, and the evaluation script flags any link no tool returned. |
| **Bounded cost** | At most 8 tool rounds per question, rate limits per visitor and overall, and capped input length. |
| **Partial failure** | A failed lookup returns a labeled error to the model, which can retry, switch source or report the gap. News skips feeds that fail and names them, and reports an error if they all do. |
| **Provider limits** | All leagues share one live-score request. Responses are cached by how quickly they change. |
| **Outages** | Expired football data is kept for up to 24 hours as a fallback, and marked as stale, apart from the background details of a match. Individual live matches return an error instead of an old score. |
| **Page speed** | League, club and player pages are served from cache and refreshed in the browser. |
| **Privacy** | Error reports exclude cookies, headers, request bodies and IP addresses, enforced by tests. |

[Architecture](./docs/ARCHITECTURE.md) covers these decisions and their trade-offs.

## Stack

| Area | Technology |
|---|---|
| Frontend | Next.js 16, React 19, TypeScript 6, Tailwind CSS 4 |
| Backend | Python 3.12, FastAPI, SQLite |
| AI | LangGraph, LangChain, Kimi (agent), Claude (daily brief) |
| Testing | pytest, Vitest, Playwright |
| Code quality | Ruff, mypy, ESLint, Prettier |
| Operations | Docker, GitHub Actions, Render, Vercel, Sentry |

## Getting started

**Requirements:** [uv](https://docs.astral.sh/uv/) (installs Python 3.12), Node.js 24 and npm.

```bash
git clone https://github.com/merfab/matchday-huddle.git
cd matchday-huddle

npm ci
npm ci --prefix frontend
uv sync --project backend
cp backend/.env.example backend/.env
```

Add your keys to `backend/.env`. The frontend needs no local settings.

| Variable | Needed for |
|---|---|
| `FOOTBALL_DATA_API_KEY` | Tables, fixtures, scores and squads ([free key](https://www.football-data.org)) |
| `MOONSHOT_API_KEY` | Chat |
| `ANTHROPIC_API_KEY` | Generating the daily brief |

Start both servers:

```bash
make dev
```

The site runs at [localhost:3000](http://localhost:3000) and the API reference at [localhost:8000/docs](http://localhost:8000/docs).

## Testing

```bash
make lint typecheck test
```

Browser tests run against a mock API:

```bash
cd frontend
npx playwright install chromium
npm run test:e2e
```

None of these need API keys. CI runs them on every pull request and push to `main`, and also checks formatting (`make format` fixes it) and builds the backend image.

Agent evaluation runs a fixed set of questions against the live model and flags ungrounded answers and unsupported links. The answers still need reading, because a clean run doesn't prove they are correct. It needs the football-data.org and Moonshot keys, and uses paid API calls:

```bash
cd backend
uv run python scripts/ask_statto.py
```

## Project structure

```text
backend/
  app.py              HTTP API, event streams, rate limits
  src/agent.py        Agent node and tools
  src/graph.py        LangGraph workflow and tool error handling
  src/daily_brief.py  Daily brief pipeline
  src/tools/          Data layer: football, FPL, news, web, Wikipedia
  scripts/            Agent evaluation and maintenance jobs
  tests/
frontend/
  src/app/            Pages
  src/components/     Shared UI
  src/lib/            API client and domain logic
  tests/e2e/          Browser tests and mock API
docs/                 Architecture and images
```

## License

Copyright © 2026 Mehari Tesfay. All rights reserved.

This repository is a public release of a privately developed codebase. The source is available for reference only.
