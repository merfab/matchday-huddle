"""Matchday Huddle API.

REST endpoints, event streams and the streaming chat with Statto.
"""

import asyncio
import hmac
import ipaddress
import json
import logging
import os
import re
import sqlite3
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse, StreamingResponse
from langchain_core.messages import AIMessage, HumanMessage
from pydantic import BaseModel, ConfigDict, Field, field_validator
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from src.agent import no_lookup_needed
from src.bracket import BracketError, BracketService
from src.graph import build_graph
from src.monitoring import init_monitoring
from src.tools import football_api, fpl_api, news
from src.tools.football_api import FootballAPIError

# Configuration
load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger(__name__)
init_monitoring()


def visitor_key(request: Request) -> str:
    """The visitor's address, for rate limiting.

    Behind Render every connection comes from its proxy. Cloudflare, in front of it, sets
    CF-Connecting-IP and rejects requests that bring their own. X-Forwarded-For is not safe
    here: a visitor can prepend any address to it.
    """
    try:
        ip = ipaddress.ip_address(request.headers.get("cf-connecting-ip", ""))
    except ValueError:
        return get_remote_address(request)
    # One IPv6 customer gets a whole /64, so single addresses would be trivial to rotate.
    return str(ipaddress.ip_network((ip, 64), strict=False)) if ip.version == 6 else str(ip)


# Rate limiting
limiter = Limiter(key_func=visitor_key)
# `or`: slowapi skips an empty limit, which would leave the chat unlimited.
_CHAT_RATE_LIMIT = os.getenv("CHAT_RATE_LIMIT") or "20/minute"
# Bounds AI spending, which per-visitor limits alone would not.
_CHAT_TOTAL_RATE_LIMIT = os.getenv("CHAT_TOTAL_RATE_LIMIT") or "100/minute"

# Size limits, since the rate limits above only count messages. The first matches the chat
# box's maxLength; 40,000 characters of English is roughly 10,000 tokens, sent on each model call.
_CHAT_MAX_QUESTION_CHARS = 2_000
_CHAT_MAX_MESSAGES = 20
_CHAT_MAX_HISTORY_CHARS = 40_000

# Global agent graph
agent_graph = None
_dashboard_cache_lock = asyncio.Lock()
_dashboard_cache_ttl_seconds = int(os.getenv("DASHBOARD_CACHE_TTL_SECONDS", "90"))
_dashboard_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_dashboard_inflight: dict[str, asyncio.Task] = {}
bracket_service: BracketService | None = None
_bracket_only_mode = os.getenv("BRACKET_ONLY_MODE", "false").lower() in {"1", "true", "yes", "on"}
_bracket_session_cookie_name = os.getenv("BRACKET_SESSION_COOKIE_NAME", "mdh_bracket_session")
_bracket_session_cookie_max_age = int(
    os.getenv("BRACKET_SESSION_COOKIE_MAX_AGE_SECONDS", str(60 * 24 * 60 * 60))
)
_bracket_session_cookie_domain = os.getenv("BRACKET_SESSION_COOKIE_DOMAIN", "").strip() or None


# Read once at startup so request handlers don't call os.getenv on every request.
_ADMIN_TOKEN = os.getenv("BRACKET_ADMIN_TOKEN", "").strip()


def get_bracket_service() -> BracketService:
    """FastAPI dependency: resolve bracket_service or raise 503."""
    if bracket_service is None:
        raise HTTPException(status_code=503, detail="Bracket service not ready")
    return bracket_service


def verify_admin_token(request: Request) -> None:
    """FastAPI dependency: validate x-admin-token header or raise 401/503."""
    if not _ADMIN_TOKEN:
        raise HTTPException(status_code=503, detail="BRACKET_ADMIN_TOKEN is not configured.")
    provided = request.headers.get("x-admin-token", "").strip()
    if not hmac.compare_digest(provided, _ADMIN_TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized")


# ---------------------------------------------------------------------------
# Cache persistence — survives pod restarts on Render / cold starts
# Uses the same SQLite DB as the bracket service (already on persistent disk).
# ---------------------------------------------------------------------------


def _cache_db_path() -> str:
    return os.getenv("BRACKET_DB_PATH", "data/bracket.db")


def _init_cache_table() -> None:
    with sqlite3.connect(_cache_db_path()) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS api_cache (
                cache_key  TEXT PRIMARY KEY,
                payload    TEXT NOT NULL,
                expires_at REAL NOT NULL
            )
        """)
        conn.commit()


async def _restore_caches() -> None:
    """Load cache entries from SQLite at startup, expired ones too while they can be a fallback."""
    now_wall = time.time()
    now_mono = time.monotonic()
    try:
        with sqlite3.connect(_cache_db_path()) as conn:
            rows = conn.execute(
                "SELECT cache_key, payload, expires_at FROM api_cache WHERE expires_at > ?",
                (now_wall - football_api.MAX_STALE_SECONDS,),
            ).fetchall()
    except Exception as exc:
        logger.warning("Could not restore API cache from SQLite: %s", exc)
        return

    football_entries: list[tuple[str, float, dict]] = []
    dashboard_restored: dict[str, tuple[float, dict]] = {}

    for key, payload_json, wall_expires in rows:
        try:
            payload = json.loads(payload_json)
            mono_expires = now_mono + (wall_expires - now_wall)
            if key.startswith("__dashboard__"):
                league = key[len("__dashboard__") :]
                dashboard_restored[league] = (mono_expires, payload)
            else:
                football_entries.append((key, mono_expires, payload))
        except Exception:
            continue

    football_api.load_cache(football_entries)
    async with _dashboard_cache_lock:
        _dashboard_cache.update(dashboard_restored)

    logger.info(
        "Restored %d football API + %d dashboard cache entries from SQLite",
        len(football_entries),
        len(dashboard_restored),
    )


async def _persist_caches() -> None:
    """Flush in-memory caches to SQLite at shutdown."""
    now_wall = time.time()
    now_mono = time.monotonic()

    football_entries = football_api.dump_cache()  # (key, mono_expires, payload)

    async with _dashboard_cache_lock:
        dashboard_entries = [
            (f"__dashboard__{league}", now_wall + (mono_expires - now_mono), payload)
            for league, (mono_expires, payload) in _dashboard_cache.items()
            if mono_expires + football_api.MAX_STALE_SECONDS > now_mono
        ]

    all_rows = [
        (key, json.dumps(payload), now_wall + (mono_expires - now_mono))
        for key, mono_expires, payload in football_entries
    ] + [
        (key, json.dumps(payload), wall_expires) for key, wall_expires, payload in dashboard_entries
    ]

    try:
        with sqlite3.connect(_cache_db_path()) as conn:
            conn.execute("DELETE FROM api_cache")
            conn.executemany(
                "INSERT INTO api_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)",
                all_rows,
            )
            conn.commit()
        logger.info("Persisted %d cache entries to SQLite", len(all_rows))
    except Exception as exc:
        logger.warning("Could not persist API cache to SQLite: %s", exc)


# Request/Response models
class ChatMessage(BaseModel):
    """Single chat message."""

    role: Literal["user", "assistant"]
    content: str


# These go into the system prompt, so they need a limit as much as the question does.
ContextFact = Annotated[str, Field(max_length=200)]


class PageContext(BaseModel):
    """Frontend page facts used to personalize the system prompt.

    All fields are optional. Unknown keys are silently dropped (the frontend may
    send forward-compatible extras; we don't want a 422 for those).
    """

    model_config = ConfigDict(extra="ignore")

    page: ContextFact | None = None
    league: ContextFact | None = None
    team: ContextFact | None = None
    player: ContextFact | None = None


class ChatRequest(BaseModel):
    """Chat request with message history."""

    messages: list[ChatMessage]
    context: PageContext | None = None

    @field_validator("messages")
    @classmethod
    def limit_size(cls, messages: list[ChatMessage]) -> list[ChatMessage]:
        if not messages or messages[-1].role != "user" or not messages[-1].content.strip():
            raise ValueError("The last message must be the visitor's question.")
        if len(messages[-1].content) > _CHAT_MAX_QUESTION_CHARS:
            raise ValueError(f"Questions can have up to {_CHAT_MAX_QUESTION_CHARS} characters.")
        # Trim old history instead of rejecting it, so a long chat keeps working.
        kept: list[ChatMessage] = []
        budget = _CHAT_MAX_HISTORY_CHARS
        for message in reversed(messages[-_CHAT_MAX_MESSAGES:]):
            # Stopping a reply before its first word leaves an empty message in the history.
            if not message.content.strip():
                continue
            budget -= len(message.content)
            if budget < 0:
                break
            kept.append(message)
        return kept[::-1]


class BracketEntryCreateRequest(BaseModel):
    """Bracket participant onboarding request."""

    name: str | None = None
    email: str | None = None
    location: str | None = None
    timezone: str | None = None
    tournament_slug: str = "wc-2026"


class BracketSavePicksRequest(BaseModel):
    """Bracket save picks request."""

    picks: dict[str, str]


class BracketProfileUpdateRequest(BaseModel):
    """Bracket profile update request."""

    name: str | None = None
    location: str | None = None
    timezone: str | None = None


class BracketResultsUpsertRequest(BaseModel):
    """Bracket result upsert payload."""

    tournament_slug: str = "wc-2026"
    results: dict[str, str]
    source: str = "manual"
    source_ref: str | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application lifecycle."""
    global agent_graph, bracket_service

    logger.info("Starting Matchday Huddle API")

    try:
        _init_cache_table()
        await _restore_caches()

        if not _bracket_only_mode:
            # Build agent graph only when chat surface is enabled.
            agent_graph = build_graph()
            logger.info("Agent graph built successfully")
        else:
            logger.info("Bracket-only mode enabled; chat graph initialization skipped")
        bracket_db_path = os.getenv("BRACKET_DB_PATH", "data/bracket.db")
        bracket_lock_at = os.getenv(
            "BRACKET_LOCK_AT", "2026-06-29T17:00:00+00:00"
        )  # picks lock 2026-06-29 11:00 AM America/Denver (MDT, UTC-6)
        bracket_service = BracketService(db_path=bracket_db_path, lock_at_iso=bracket_lock_at)
        logger.info("Bracket service initialized at %s", bracket_db_path)

    except Exception as exc:
        logger.error("Failed to initialize application: %s", exc, exc_info=True)
        raise

    yield

    try:
        await _persist_caches()
        await football_api.close_client()
        await news.close_client()
    except Exception as exc:
        logger.warning("Error while closing http clients: %s", exc)

    logger.info("Shutting down application")


app = FastAPI(
    title="Matchday Huddle API",
    description="Live football data, news and the Statto chat agent",
    docs_url="/docs",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# Register rate limiter
app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    detail = "That's a lot of questions at once. Try again in a minute."
    return JSONResponse(status_code=429, content={"detail": detail})


# Configure CORS
allowed_origins_env = os.getenv("ALLOWED_ORIGINS")
if not allowed_origins_env:
    allowed_origins = [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:3002",
        "http://localhost:8000",
        "http://127.0.0.1:3000",
    ]
else:
    allowed_origins = [origin.strip() for origin in allowed_origins_env.split(",")]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=3600,
)


@app.exception_handler(BracketError)
async def bracket_error_handler(request: Request, exc: BracketError) -> JSONResponse:
    """Map BracketError to an HTTP response so endpoints don't repeat try/except."""
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    if _bracket_only_mode:
        path = request.url.path
        is_allowed = (
            path == "/"
            or path == "/health"
            or path == "/docs"
            or path == "/openapi.json"
            or path == "/favicon.ico"
            or path.startswith("/api/bracket")
        )
        if not is_allowed:
            return JSONResponse(status_code=404, content={"detail": "Not Found"})

    response: Response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    return response


def _get_bracket_session_token(request: Request) -> str | None:
    return request.cookies.get(_bracket_session_cookie_name)


def _should_use_secure_cookie(request: Request) -> bool:
    configured = os.getenv("BRACKET_SESSION_COOKIE_SECURE", "").strip().lower()
    if configured in {"1", "true", "yes", "on"}:
        return True
    if configured in {"0", "false", "no", "off"}:
        return False

    host = (request.url.hostname or "").lower()
    if host in {"localhost", "127.0.0.1"}:
        return False
    return request.url.scheme == "https"


def _set_bracket_session_cookie(response: Response, request: Request, session_token: str) -> None:
    response.set_cookie(
        key=_bracket_session_cookie_name,
        value=session_token,
        max_age=_bracket_session_cookie_max_age,
        httponly=True,
        secure=_should_use_secure_cookie(request),
        samesite="lax",
        domain=_bracket_session_cookie_domain,
        path="/",
    )


def _clear_bracket_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=_bracket_session_cookie_name,
        httponly=True,
        secure=_should_use_secure_cookie(request),
        samesite="lax",
        domain=_bracket_session_cookie_domain,
        path="/",
    )


@app.get("/")
async def root():
    """Redirect to the frontend app."""
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").strip().rstrip("/")
    if _bracket_only_mode and not frontend_url.endswith("/bracket"):
        frontend_url = f"{frontend_url}/bracket"
    return RedirectResponse(url=frontend_url, status_code=307)


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    graph_ready = agent_graph is not None
    bracket_ready = bracket_service is not None
    healthy = bracket_ready if _bracket_only_mode else graph_ready
    return {
        "status": "healthy" if healthy else "unhealthy",
        "service": "Matchday Huddle API",
        "graph_ready": graph_ready,
        "bracket_ready": bracket_ready,
        "bracket_only_mode": _bracket_only_mode,
        "commit": os.environ.get("RENDER_GIT_COMMIT"),
    }


# =============================================================================
# Data API Endpoints (direct access, no LLM)
# =============================================================================


@app.get("/api/dashboard")
async def get_dashboard(league: str = "premier_league"):
    """Get homepage dashboard data in one call with cache + stale fallback."""
    return await _get_dashboard_cached(league)


@app.get("/api/bracket/config")
async def get_bracket_config(
    tournament_slug: str = "wc-2026",
    svc: BracketService = Depends(get_bracket_service),
):
    """Get bracket structure and tournament lock status."""
    return await asyncio.to_thread(svc.get_config, tournament_slug)


@app.post("/api/bracket/entry")
async def create_bracket_entry(
    payload: BracketEntryCreateRequest,
    request: Request,
    response: Response,
    svc: BracketService = Depends(get_bracket_service),
):
    """Create a bracket entry and bind it to the current browser session."""
    entry = await asyncio.to_thread(
        svc.create_or_get_entry,
        payload.name,
        payload.email,
        payload.location,
        payload.tournament_slug,
        payload.timezone,
        _get_bracket_session_token(request),
    )
    session_token = await asyncio.to_thread(svc.create_session, entry["entry_id"])
    _set_bracket_session_cookie(response, request, session_token)
    return entry


@app.get("/api/bracket/me")
async def get_my_bracket_entry(
    request: Request,
    tournament_slug: str | None = None,
    svc: BracketService = Depends(get_bracket_service),
):
    """Get the current bracket entry for the caller's session."""
    return await asyncio.to_thread(
        svc.get_entry_by_session,
        _get_bracket_session_token(request),
        tournament_slug,
    )


@app.patch("/api/bracket/me/profile")
async def update_my_bracket_profile(
    payload: BracketProfileUpdateRequest,
    request: Request,
    svc: BracketService = Depends(get_bracket_service),
):
    """Update the current draft bracket profile."""
    return await asyncio.to_thread(
        svc.update_profile,
        _get_bracket_session_token(request),
        name=payload.name,
        location=payload.location,
        timezone_name=payload.timezone,
    )


@app.put("/api/bracket/me/picks")
async def save_my_bracket_picks(
    payload: BracketSavePicksRequest,
    request: Request,
    svc: BracketService = Depends(get_bracket_service),
):
    """Save bracket picks as draft for the current session."""
    entry = await asyncio.to_thread(svc.get_entry_by_session, _get_bracket_session_token(request))
    return await asyncio.to_thread(
        svc.save_picks, entry["entry_id"], payload.picks, _get_bracket_session_token(request)
    )


@app.post("/api/bracket/me/submit")
async def submit_my_bracket(
    request: Request,
    svc: BracketService = Depends(get_bracket_service),
):
    """Submit bracket picks for the current session."""
    entry = await asyncio.to_thread(svc.get_entry_by_session, _get_bracket_session_token(request))
    return await asyncio.to_thread(
        svc.submit_entry, entry["entry_id"], _get_bracket_session_token(request)
    )


@app.delete("/api/bracket/session", status_code=204)
async def clear_bracket_session(
    request: Request,
    response: Response,
    svc: BracketService = Depends(get_bracket_service),
):
    """Clear the current bracket session cookie."""
    await asyncio.to_thread(svc.clear_session, _get_bracket_session_token(request))
    _clear_bracket_session_cookie(response, request)
    response.status_code = 204
    return response


@app.get("/api/bracket/leaderboard")
async def get_bracket_leaderboard(
    tournament_slug: str = "wc-2026",
    limit: int = Query(default=100, ge=1, le=500),
    svc: BracketService = Depends(get_bracket_service),
):
    """Get scored leaderboard + participation analytics."""
    return await asyncio.to_thread(svc.get_leaderboard, tournament_slug, limit)


@app.get("/api/bracket/results")
async def get_bracket_results(
    tournament_slug: str = "wc-2026",
    svc: BracketService = Depends(get_bracket_service),
):
    """Get current bracket match results and scoring progress."""
    return await asyncio.to_thread(svc.get_results, tournament_slug)


@app.put("/api/bracket/results")
async def upsert_bracket_results(
    payload: BracketResultsUpsertRequest,
    svc: BracketService = Depends(get_bracket_service),
    _: None = Depends(verify_admin_token),
):
    """Upsert official results and recompute scores (admin only)."""
    return await asyncio.to_thread(
        svc.upsert_results,
        payload.tournament_slug,
        payload.results,
        payload.source,
        payload.source_ref,
    )


_NEWS_UNAVAILABLE = "News unavailable. Try again shortly."
_FOOTBALL_UNAVAILABLE = "Football data unavailable. Try again shortly."
_LEADERBOARD_UNAVAILABLE = "Leaderboard unavailable. Try again shortly."
_CHAT_UNAVAILABLE = "Statto is unavailable right now. Try again shortly."


@app.get("/api/news")
async def get_news(
    source: str | None = None,
    competition: str | None = None,
    search: str | None = None,
    limit: int = Query(default=10, ge=1, le=50),
):
    """Get latest news."""
    try:
        return await news.get_news(source, competition, search, limit)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except news.NewsUnavailableError:
        raise HTTPException(status_code=503, detail=_NEWS_UNAVAILABLE)
    except Exception as e:
        logger.error("News error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_NEWS_UNAVAILABLE)


@app.get("/api/transfers")
async def get_transfers(team: str | None = None, limit: int = Query(default=10, ge=1, le=50)):
    """Get transfer news."""
    try:
        return await news.get_transfer_news(team, limit)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except news.NewsUnavailableError:
        raise HTTPException(status_code=503, detail=_NEWS_UNAVAILABLE)
    except Exception as e:
        logger.error("Transfers error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_NEWS_UNAVAILABLE)


@app.get("/api/fpl/manager/{manager_id}")
async def get_fpl_manager(manager_id: int):
    """FPL manager summary + GW history."""
    try:
        return await fpl_api.get_manager(manager_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except fpl_api.FPLUnavailableError as e:
        logger.warning("FPL manager unavailable: %s", e)
        raise HTTPException(status_code=502, detail="FPL data unavailable. Try again shortly.")
    except Exception as e:
        logger.error("FPL manager error: %s", e, exc_info=True)
        raise HTTPException(status_code=502, detail="FPL data unavailable. Try again shortly.")


@app.get("/api/fpl/manager/{manager_id}/squad")
async def get_fpl_squad(manager_id: int):
    """FPL current GW squad with player details."""
    try:
        return await fpl_api.get_squad(manager_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except fpl_api.FPLUnavailableError as e:
        logger.warning("FPL squad unavailable: %s", e)
        raise HTTPException(status_code=502, detail="FPL data unavailable. Try again shortly.")
    except Exception as e:
        logger.error("FPL squad error: %s", e, exc_info=True)
        raise HTTPException(status_code=502, detail="FPL data unavailable. Try again shortly.")


@app.get("/api/bracket/backup")
def download_bracket_backup(
    _: None = Depends(verify_admin_token),
    svc: BracketService = Depends(get_bracket_service),
) -> Response:
    """The whole database, names and emails included (admin only)."""
    return Response(
        svc.backup(),
        media_type="application/vnd.sqlite3",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/matches")
async def get_all_matches():
    """Every league's matches from the last two days to a week ahead."""
    try:
        return await football_api.get_all_matches()
    except FootballAPIError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("All matches error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


@app.get("/api/match/{match_id}")
async def get_match_detail(match_id: int):
    """Get live match detail: score, goals, bookings."""
    try:
        return await football_api.get_match(match_id)
    except FootballAPIError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Match detail error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


@app.get("/api/team/{team_id}")
async def get_team_info(team_id: int):
    """Get team details including squad."""
    try:
        return await football_api.get_team_details(team_id)
    except FootballAPIError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Team info error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


@app.get("/api/team/{team_id}/matches")
async def get_team_matches(team_id: int, limit: int = Query(default=10, ge=1, le=50)):
    """Get recent matches for a team."""
    try:
        return await football_api.get_team_matches(team_id, limit=limit)
    except FootballAPIError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Team matches error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


@app.get("/api/search")
async def search(q: str = Query(min_length=2, max_length=50)):
    """Find teams and players by name."""
    try:
        return await football_api.search(q)
    except football_api.SearchUnavailableError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.get("/api/search/ids")
async def search_ids():
    """Ids of every club and scorer worth listing in the sitemap."""
    try:
        return await football_api.search_ids()
    except football_api.SearchUnavailableError as e:
        raise HTTPException(status_code=503, detail=str(e))


@app.get("/api/player/{player_id}")
async def get_player_info(player_id: int):
    """Get player details."""
    try:
        return await football_api.get_player_details(player_id)
    except FootballAPIError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Player info error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


async def _get_dashboard_cached(league: str) -> dict[str, Any]:
    if league not in football_api.COMPETITIONS:
        raise HTTPException(status_code=400, detail="Unknown league.")
    now = time.monotonic()
    async with _dashboard_cache_lock:
        cached = _dashboard_cache.get(league)
        if cached and cached[0] > now:
            return {"stale": False, **cached[1]}
        if (
            cached
            and football_api.is_cooling_down()
            and not await football_api.has_fresh_scores()
            and cached[0] + football_api.MAX_STALE_SECONDS > now
        ):
            return _as_stale(cached[1], age=now - cached[0])

        task = _dashboard_inflight.get(league)
        if task is None:
            task = asyncio.create_task(_refresh_dashboard(league))
            # Mark a failure as seen even if every caller has gone, so asyncio doesn't log it.
            task.add_done_callback(lambda t: t.cancelled() or t.exception())
            _dashboard_inflight[league] = task

    try:
        # Shielded: one caller disconnecting must not cancel the build others wait on.
        payload = await asyncio.shield(task)
        return {"stale": False, **payload}
    except FootballAPIError as e:
        async with _dashboard_cache_lock:
            stale = _dashboard_cache.get(league)
        if stale and stale[0] + football_api.MAX_STALE_SECONDS > now:
            logger.warning("Serving stale dashboard cache for %s: %r", league, e)
            return _as_stale(stale[1], age=now - stale[0])
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except Exception as e:
        logger.error("Dashboard error for %s: %s", league, e, exc_info=True)
        raise HTTPException(status_code=500, detail=_FOOTBALL_UNAVAILABLE)


def _as_stale(payload: dict[str, Any], age: float) -> dict[str, Any]:
    return {
        **payload,
        "live_fixtures": payload["live_fixtures"]
        if age < football_api.MAX_STALE_LIVE_SECONDS
        else [],
        "upcoming_fixtures": [
            f
            for f in payload["upcoming_fixtures"]
            if not football_api.is_kickoff_past(f["status"], f["date"])
        ],
        "stale": True,
    }


async def _refresh_dashboard(league: str) -> dict[str, Any]:
    try:
        payload = await _build_dashboard_payload(league)
        async with _dashboard_cache_lock:
            _dashboard_cache[league] = (time.monotonic() + _dashboard_cache_ttl_seconds, payload)
        return payload
    finally:
        async with _dashboard_cache_lock:
            _dashboard_inflight.pop(league, None)


async def _scorers_or_empty(league: str) -> dict[str, Any]:
    # Scorers are a side panel; a rate-limited scorer call must not fail the whole page.
    try:
        return await football_api.get_top_scorers(league, limit=20)
    except FootballAPIError as e:
        logger.warning("Dashboard scorers unavailable for %s: %s", league, e)
        return {"scorers": []}


async def _news_or_empty(competition: str) -> dict[str, Any]:
    # News is a side panel too; its feeds being down must not fail the whole page.
    try:
        return await news.get_news(competition=competition, limit=8)
    except news.NewsUnavailableError as e:
        logger.warning("Dashboard news unavailable for %s: %s", competition, e)
        return {"articles": []}


async def _build_dashboard_payload(league: str) -> dict[str, Any]:
    league_news_term = {
        "premier_league": "premier league",
        "la_liga": "la liga",
        "bundesliga": "bundesliga",
        "serie_a": "serie a",
        "ligue_1": "ligue 1",
        "champions_league": "champions league",
    }.get(league, league)

    # A saved table is better than losing fresh scores with it.
    standings_task = football_api.get_standings(league, is_stale_ok=True)
    fixtures_task = football_api.get_dashboard_fixtures(
        league, limit_recent=20, limit_upcoming=20, limit_live=20
    )
    scorers_task = _scorers_or_empty(league)
    news_task = _news_or_empty(league_news_term)

    standings_res, fixtures_res, scorers_res, news_res = await asyncio.gather(
        standings_task, fixtures_task, scorers_task, news_task
    )

    return {
        "league": league,
        "competition": standings_res.get("competition"),
        "standings": standings_res.get("standings", []),
        "live_fixtures": fixtures_res.get("live_fixtures", []),
        "recent_fixtures": fixtures_res.get("recent_fixtures", []),
        "upcoming_fixtures": fixtures_res.get("upcoming_fixtures", []),
        "scorers": scorers_res.get("scorers", []),
        "stale": standings_res.get("stale", False) or scorers_res.get("stale", False),
        "news": news_res.get("articles", []),
    }


# =============================================================================
# Chat Endpoints
# =============================================================================


@app.post("/chat/stream")
# The innermost limit counts first, so a blocked visitor doesn't use up everyone's total.
@limiter.limit(_CHAT_TOTAL_RATE_LIMIT, key_func=lambda: "everyone")
@limiter.limit(_CHAT_RATE_LIMIT)
async def stream_chat_response(request: Request, chat_request: ChatRequest):
    """Stream chat response as Server-Sent Events.

    Event protocol:
      - {"type": "status"}                  emitted on every tool call start
      - {"type": "delta",  "content": str}  token-level append for the assistant
      - {"type": "done"}                    end of stream
      - {"type": "error",  "message": str}  fatal error
    """
    if agent_graph is None:
        raise HTTPException(status_code=503, detail="Service not ready")

    graph = agent_graph

    lc_messages = [
        HumanMessage(content=msg.content) if msg.role == "user" else AIMessage(content=msg.content)
        for msg in chat_request.messages
    ]

    state: dict[str, Any] = {"messages": lc_messages}
    if chat_request.context:
        state["page_context"] = chat_request.context.model_dump(exclude_none=True)

    async def event_generator():
        has_answer = False
        try:
            async for event in graph.astream_events(state, version="v2"):
                if await request.is_disconnected():
                    logger.info("Client disconnected from /chat/stream")
                    return

                kind = event.get("event")

                if kind == "on_tool_start" and event.get("name") != no_lookup_needed.name:
                    payload = {"type": "status", "tool": event.get("name")}
                    yield f"data: {json.dumps(payload)}\n\n"
                    continue

                if kind == "on_chat_model_stream":
                    chunk = event.get("data", {}).get("chunk")
                    if chunk is None:
                        continue
                    content = getattr(chunk, "content", None)
                    if isinstance(content, str) and content:
                        has_answer = True
                        yield f"data: {json.dumps({'type': 'delta', 'content': content})}\n\n"

            if not has_answer:  # The model can spend its whole limit on thinking.
                raise RuntimeError("The model returned no answer")
            yield f"data: {json.dumps({'type': 'done'})}\n\n"

        except Exception as exc:
            logger.warning("Streaming error", exc_info=True)
            # Errors go to Sentry, and a provider's message can quote the visitor's question.
            logger.error("Chat failed: %s", type(exc).__name__)
            error_data = json.dumps({"type": "error", "message": _CHAT_UNAVAILABLE})
            yield f"data: {error_data}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",  # disable nginx/Render proxy buffering
}


@app.get("/api/events")
async def dashboard_events(request: Request, league: str = Query(default="premier_league")):
    """Server-Sent Events stream for live dashboard updates (standings, fixtures, scorers, news).

    Pushes a fresh payload every 30 s. Falls back to polling if the connection drops.
    Blocked in BRACKET_ONLY_MODE (the middleware returns 404 before reaching here).
    """
    if league not in football_api.COMPETITIONS:
        raise HTTPException(status_code=400, detail="Unknown league.")

    async def event_stream():
        while True:
            if await request.is_disconnected():
                break
            try:
                data = await _get_dashboard_cached(league)
                yield f"data: {json.dumps(data)}\n\n"
            except Exception as exc:
                logger.warning("Dashboard SSE error for %s: %s", league, exc)
                yield f"event: error\ndata: {json.dumps({'detail': _FOOTBALL_UNAVAILABLE})}\n\n"
            await asyncio.sleep(30)

    return StreamingResponse(event_stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


@app.get("/api/bracket/events")
async def bracket_events(
    request: Request,
    tournament_slug: str = Query(default="wc-2026"),
    limit: int = Query(default=100, ge=1, le=500),
    svc: BracketService = Depends(get_bracket_service),
):
    """Server-Sent Events stream for live bracket leaderboard updates.

    Pushes a fresh leaderboard payload every 30 s. Works in BRACKET_ONLY_MODE.
    """

    async def event_stream():
        while True:
            if await request.is_disconnected():
                break
            try:
                data = await asyncio.to_thread(svc.get_leaderboard, tournament_slug, limit)
                yield f"data: {json.dumps(data)}\n\n"
            except Exception as exc:
                logger.warning("Bracket SSE error for %s: %s", tournament_slug, exc)
                yield f"event: error\ndata: {json.dumps({'detail': _LEADERBOARD_UNAVAILABLE})}\n\n"
            await asyncio.sleep(30)

    return StreamingResponse(event_stream(), media_type="text/event-stream", headers=_SSE_HEADERS)


# =============================================================================
# Daily Digest (AI-generated brief, populated by the daily-brief GitHub Actions
# cron writing into backend/data/briefs/YYYY-MM-DD.md).
# =============================================================================


_DIGEST_DATA_DIR = Path(__file__).resolve().parent / "data"
_DIGEST_BRIEFS_DIR = _DIGEST_DATA_DIR / "briefs"
_DIGEST_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _read_brief(date_iso: str) -> str | None:
    path = _DIGEST_BRIEFS_DIR / f"{date_iso}.md"
    if not path.exists():
        return None
    try:
        return path.read_text(encoding="utf-8")
    except OSError as exc:
        logger.warning("Could not read %s: %s", path, exc)
        return None


def _list_brief_dates() -> list[str]:
    if not _DIGEST_BRIEFS_DIR.exists():
        return []
    return sorted(
        (path.stem for path in _DIGEST_BRIEFS_DIR.glob("*.md") if _DIGEST_DATE_RE.match(path.stem)),
        reverse=True,
    )


@app.get("/api/digests/latest")
async def get_latest_digest():
    """Return the most recent daily digest, 404 if none exist yet."""
    dates = _list_brief_dates()
    if not dates:
        raise HTTPException(status_code=404, detail="No digests available yet")
    latest = dates[0]
    return {"date": latest, "brief_markdown": _read_brief(latest)}


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("app:app", host="0.0.0.0", port=port, reload=True, log_level="info")
