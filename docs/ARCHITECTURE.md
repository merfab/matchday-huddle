# Architecture

```mermaid
flowchart LR
  Browser --> Web["Next.js · Vercel"]
  Browser --> API["FastAPI · Render"]
  Web --> API
  API --> DB[("SQLite<br/>bracket + cache")]
  API --> Data["football-data.org<br/>FPL · RSS news<br/>Wikipedia · web search"]
  API --> LLM["Kimi<br/>chat"]
  Job["Daily brief job"] --> Data
  Job --> LLM
  Job --> Claude["Claude<br/>writes the brief"]
```

The frontend and backend are separate packages. They share no code and talk only over HTTP.

| Where | What |
|---|---|
| `backend/app.py` | HTTP routes, chat streaming, rate limits |
| `backend/src/agent.py`, `graph.py`, `prompts.py`, `llm.py` | Statto, the AI agent |
| `backend/src/daily_brief.py` | Daily brief: Kimi researches, Claude writes |
| `backend/src/tools/` | Data sources: football-data.org, FPL, news, Wikipedia, web search |
| `backend/src/bracket.py` | World Cup 2026 bracket game, now an archive |
| `frontend/src/app/` | Pages |
| `frontend/src/components/`, `frontend/src/lib/` | Shared UI, and data and formatting helpers |

## Chat

1. The browser posts the conversation to `/chat/stream`, with a note of which page it's on.
2. The LangGraph workflow alternates between the model and its tools until the model answers.
3. The answer streams back as it's written. Failures arrive as an explicit `error` event, never as text that looks like an answer.

An early version returned model errors as ordinary messages, so users saw an empty bubble and the daily brief treated the error text as research. Errors now go to the code that handles them.

## Working within a free data plan

The football data provider allows about 10 requests a minute, which shaped most of the backend:

- **One request for all live scores.** Pages used to download a whole season to learn a few scores. Seasons are now cached for 30 minutes, with live scores laid on top from one shared request. In a simulated hour with six leagues playing, requests fell from 263 to 138.
- **Saved data beats an error page.** Expired responses are kept for up to 24 hours as a fallback and marked `stale`, and the page says so. A live match never falls back, because an old score that looks current is worse than an error.
- **A pause after failures.** After a rate limit or outage, requests that have a saved copy skip the provider for 30 seconds.

## Privacy and safety

- Error reports leave out cookies, headers, request bodies and IP addresses. Tests trigger a real crash and check the outgoing report for planted secrets.
- Chat limits questions to 2,000 characters and trims long histories, on top of its rate limits.
- A content security policy limits what pages can load.

## Testing

| Layer | Tool | Covers |
|---|---|---|
| Backend | pytest | Agent loop, tool failures, streaming, caching, scoring |
| Frontend units | Vitest | Dates and time zones, league zones, data helpers |
| Browser | Playwright, with a fake API | User journeys, error states, security headers |
| Real model | `backend/scripts/ask_statto.py` | Whether answers rest on a real lookup |

The last one isn't part of CI: it costs money, and answers vary from run to run.
