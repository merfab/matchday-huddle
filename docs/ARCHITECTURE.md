# Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/architecture-dark.svg">
  <img alt="System architecture: a Next.js frontend and a FastAPI backend, with two AI workflows on a shared data layer" src="./images/architecture-light.svg">
</picture>

## Components

| Component | Responsibility | Code |
|---|---|---|
| Web | Renders and caches pages | [`frontend/src/app`](../frontend/src/app) |
| API | REST endpoints, event streams, rate limits | [`backend/app.py`](../backend/app.py) |
| Agent | Chat, and research for the daily brief | [`agent.py`](../backend/src/agent.py), [`graph.py`](../backend/src/graph.py), [`prompts.py`](../backend/src/prompts.py) |
| Daily brief | Scheduled editorial pipeline | [`daily_brief.py`](../backend/src/daily_brief.py) |
| Data layer | External sources, caching, failure handling | [`backend/src/tools`](../backend/src/tools) |
| Bracket | World Cup 2026 prediction game, archived | [`bracket.py`](../backend/src/bracket.py) |
| SQLite | Bracket entries, and the cache between restarts | [`bracket.py`](../backend/src/bracket.py), [`app.py`](../backend/app.py) |

## Agent

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/agent-dark.svg">
  <img alt="Agent loop: the agent node calls tools through a tool node until it can answer" src="./images/agent-light.svg">
</picture>

### Request flow

1. The browser posts the conversation and the current page to `/chat/stream`.
2. The agent node calls the model with `tool_choice="required"`, so a new question always starts with a tool call. A no-op tool covers small talk.
3. The tool node runs the requested calls and returns their results. The model then calls more tools or answers.
4. The answer streams to the browser as server-sent events: `status`, `delta`, `done` or `error`.

### Limits

| Limit | Value |
|---|---|
| Tool rounds per question | 8, then a final answer with tools disabled |
| Messages | 20 a minute per visitor, 100 a minute overall |
| Question length | 2,000 characters |
| Conversation history | 20 messages and 40,000 characters, oldest trimmed first |

### Failure handling

- **Invalid arguments** return to the model with the reason, so it can correct the call.
- **Provider failures** return a labeled error. Results from other tools are kept. News tools skip feeds that fail and name those outlets in the result, so Statto can say what it couldn't check. They return an error if every feed fails.
- **Unexpected errors** are logged in full. The model sees only a generic message.
- **Model failures** reach the browser as an `error` event, never as answer text.

### Evaluation

Unit tests use a fake model to verify control flow. [`ask_statto.py`](../backend/scripts/ask_statto.py) runs fixed questions against the live model and flags answers without a successful lookup and links that no tool returned. Factual accuracy is reviewed by a person, because correct answers change over time. It runs on demand rather than in CI, since it has a cost and its output varies.

## Daily brief

A scheduled GitHub Actions job, separate from the API. It reuses the agent and data layer code, but not the API's in-memory cache.

1. Fetch verified results and fixtures from the football provider.
2. Run the agent with a research prompt to collect stories.
3. Write the brief with Claude in a single call, grounded in the fixtures and notes.
4. Normalize the formatting and commit the brief as Markdown, which the API then serves.

Each stage degrades independently: a league that fails is skipped, failed research leaves the fixtures, and Kimi writes the brief if Claude is unavailable.

## Data layer

The football provider allows about 10 requests a minute across all visitors, so request volume is the main constraint on the design.

| Data | Cached for |
|---|---|
| Live scores | 45 seconds, or 20 for a single match |
| League page responses | 90 seconds, on top of the times below |
| Tables | 5 minutes around matches, up to 6 hours otherwise |
| Season matches | 30 minutes |
| Squads and player profiles | 6 hours |
| News feeds | 2 minutes |
| Fantasy Premier League | 5 minutes for managers, 1 hour for players |

- **Shared live scores.** One request covers every league, and its scores are merged into each cached season. In a simulated hour with six leagues playing, this cut provider requests from 263 to 138.
- **Score delay.** The free plan delays scores. In one evening of live matches, goals and final whistles arrived about 3 to 5 minutes late, and half-time wasn't reported. Polling more often wouldn't help.
- **Stale fallback.** Expired football responses are kept for up to 24 hours and used if the provider fails or sends an empty table. They then carry `stale: true`, which the site shows and Statto mentions. Table position, form and head-to-head in match details are the exception. A single live match never uses this, because an old score could pass for a current one.
- **Cooldown.** After a rate limit or outage, requests with a saved copy skip the provider for 30 seconds.
- **Restarts.** The cache is saved to SQLite on shutdown and restored on startup.

## Frontend

- **Rendering.** League, club and player pages are cached on the server and refreshed in the browser, so the first view is fast and can be indexed by search engines.
- **Live updates.** League pages subscribe to server-sent events and fall back to polling.
- **Shared components.** Pages and side panels use the same club and player components.

## Security and privacy

- A content security policy restricts what pages can load and connect to.
- Administrative endpoints require a token, compared in constant time, and are disabled when none is configured.
- Error reports exclude cookies, headers, request bodies and IP addresses. Tests trigger a real error and inspect the outgoing report.

## Trade-offs

| Decision | Benefit | Cost |
|---|---|---|
| SQLite and an in-process cache | No extra infrastructure | One backend instance |
| Mandatory first tool call | Answers start from current data | Extra latency on every question |
| Stale data during outages | Pages stay available | Data can be more than a day old |
| Free data plan | No data cost | Scores a few minutes late, no line-ups or goal events |
