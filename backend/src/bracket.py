"""Bracket persistence and validation service."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import secrets
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import RLock
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

# FIFA World Cup 2026 — 48 teams, 12 groups, knockouts starting Round of 32.
# We render placeholder seeds ("1A" = Group A winner, "2A" = Group A runner-up,
# "3rd-1"…"3rd-8" = the eight best third-placed teams) so the bracket structure
# is visible from launch while picks remain locked until 2026-06-28.
# Real teams replace these seeds incrementally as group positions lock: each
# finished group's 1st/2nd are written to data/bracket_resolved.json by
# scripts/fill_bracket.py and applied below (see _apply_resolved_overlay). The
# eight "3rd-N" slots wait until the group stage fully concludes (2026-06-27).

TEAM_IDS: dict[str, int] = {
    "1A": -1, "1B": -1, "1C": -1, "1D": -1, "1E": -1, "1F": -1,
    "1G": -1, "1H": -1, "1I": -1, "1J": -1, "1K": -1, "1L": -1,
    "2A": -1, "2B": -1, "2C": -1, "2D": -1, "2E": -1, "2F": -1,
    "2G": -1, "2H": -1, "2I": -1, "2J": -1, "2K": -1, "2L": -1,
    "3rd-1": -1, "3rd-2": -1, "3rd-3": -1, "3rd-4": -1,
    "3rd-5": -1, "3rd-6": -1, "3rd-7": -1, "3rd-8": -1,
}  # fmt: skip

# 16 R32 matches, ordered to reproduce the FIFA World Cup 2026 knockout bracket
# AS PLAYED (this bracket is now an archive of the completed tournament). The R32
# leaves are arranged so each adjacent pair (r32_1/r32_2, r32_3/r32_4, …) is the
# tie that actually met in the Round of 16, so the standard consecutive
# BRACKET_FLOW below folds them into the real R16/QF/SF/Final path — Spain beat
# Argentina in the final. Seeds still resolve to teams via bracket_resolved.json;
# only their slot order changed from the pre-tournament draw.
BRACKET_MATCHES: dict[str, dict[str, str]] = {
    # Top half — left side of bracket (sf_1 path)
    "r32_1": {"home": "1E", "away": "3rd-1", "id": "r32_1"},  # Germany v Paraguay
    "r32_2": {"home": "1I", "away": "3rd-2", "id": "r32_2"},  # France v Sweden
    "r32_3": {"home": "2A", "away": "2B", "id": "r32_3"},  # South Africa v Canada
    "r32_4": {"home": "1F", "away": "2C", "id": "r32_4"},  # Netherlands v Morocco
    "r32_5": {"home": "2K", "away": "2L", "id": "r32_5"},  # Portugal v Croatia
    "r32_6": {"home": "1H", "away": "2J", "id": "r32_6"},  # Spain v Austria
    "r32_7": {"home": "1D", "away": "3rd-5", "id": "r32_7"},  # United States v Bosnia-Herzegovina
    "r32_8": {"home": "1G", "away": "3rd-6", "id": "r32_8"},  # Belgium v Senegal
    # Bottom half — right side of bracket (sf_2 path)
    "r32_9": {"home": "1C", "away": "2F", "id": "r32_9"},  # Brazil v Japan
    "r32_10": {"home": "2E", "away": "2I", "id": "r32_10"},  # Ivory Coast v Norway
    "r32_11": {"home": "1A", "away": "3rd-3", "id": "r32_11"},  # Mexico v Ecuador
    "r32_12": {"home": "1L", "away": "3rd-4", "id": "r32_12"},  # England v Congo DR
    "r32_13": {"home": "1J", "away": "2H", "id": "r32_13"},  # Argentina v Cape Verde Islands
    "r32_14": {"home": "2D", "away": "2G", "id": "r32_14"},  # Australia v Egypt
    "r32_15": {"home": "1B", "away": "3rd-7", "id": "r32_15"},  # Switzerland v Algeria
    "r32_16": {"home": "1K", "away": "3rd-8", "id": "r32_16"},  # Colombia v Ghana
}

logger = logging.getLogger(__name__)

# Real teams are layered in as data (not by editing the seeds above) once group
# positions lock. `scripts/fill_bracket.py` writes data/bracket_resolved.json as
# {"1A": {"name": "Mexico", "id": 769, "tla": "MEX", "crest": "https://..."}, ...};
# we apply it to the seed placeholders at import so config, pick validation, and
# scoring all see the same teams. TEAM_META carries the flag crest URL and FIFA
# 3-letter code per resolved team for the bracket UI (seeds have no metadata).
_RESOLVED_OVERLAY_PATH = Path(__file__).resolve().parent.parent / "data" / "bracket_resolved.json"

TEAM_META: dict[str, dict[str, str]] = {}


def _apply_resolved_overlay(
    resolved: dict[str, dict[str, Any]],
    matches: dict[str, dict[str, str]],
    team_ids: dict[str, int],
    team_meta: dict[str, dict[str, str]] | None = None,
) -> None:
    """Replace seed placeholders (e.g. "1A") with resolved country names in place."""
    for seed, info in resolved.items():
        name, team_id = info.get("name"), info.get("id")
        if not name or team_id is None:
            continue
        team_ids[name] = int(team_id)
        if team_meta is not None:
            team_meta[name] = {"tla": info.get("tla") or name, "crest": info.get("crest") or ""}
        for match in matches.values():
            if match["home"] == seed:
                match["home"] = name
            if match["away"] == seed:
                match["away"] = name


def _load_resolved_overlay() -> dict[str, dict[str, Any]]:
    try:
        return json.loads(_RESOLVED_OVERLAY_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (ValueError, OSError) as exc:
        logger.warning("Ignoring unreadable bracket overlay %s: %s", _RESOLVED_OVERLAY_PATH, exc)
        return {}


_apply_resolved_overlay(_load_resolved_overlay(), BRACKET_MATCHES, TEAM_IDS, TEAM_META)

BRACKET_FLOW: dict[str, tuple[str, str]] = {
    "r16_1": ("r32_1", "r32_2"),
    "r16_2": ("r32_3", "r32_4"),
    "r16_3": ("r32_5", "r32_6"),
    "r16_4": ("r32_7", "r32_8"),
    "r16_5": ("r32_9", "r32_10"),
    "r16_6": ("r32_11", "r32_12"),
    "r16_7": ("r32_13", "r32_14"),
    "r16_8": ("r32_15", "r32_16"),
    "qf_1": ("r16_1", "r16_2"),
    "qf_2": ("r16_3", "r16_4"),
    "qf_3": ("r16_5", "r16_6"),
    "qf_4": ("r16_7", "r16_8"),
    "sf_1": ("qf_1", "qf_2"),
    "sf_2": ("qf_3", "qf_4"),
    "final": ("sf_1", "sf_2"),
}

# 3rd-place playoff intentionally omitted: it requires the user to pick the SF
# *loser*, not winner, which doesn't fit the existing "pick the winner" model
# without extra schema. The final is the only post-SF match users pick.
MATCH_ORDER = [
    "r32_1", "r32_2", "r32_3", "r32_4", "r32_5", "r32_6", "r32_7", "r32_8",
    "r32_9", "r32_10", "r32_11", "r32_12", "r32_13", "r32_14", "r32_15", "r32_16",
    "r16_1", "r16_2", "r16_3", "r16_4", "r16_5", "r16_6", "r16_7", "r16_8",
    "qf_1", "qf_2", "qf_3", "qf_4",
    "sf_1", "sf_2",
    "final",
]  # fmt: skip

REQUIRED_PICKS = len(MATCH_ORDER)

ROUND_BY_MATCH: dict[str, str] = {
    **{f"r32_{i}": "r32" for i in range(1, 17)},
    **{f"r16_{i}": "r16" for i in range(1, 9)},
    **{f"qf_{i}": "qf" for i in range(1, 5)},
    **{f"sf_{i}": "sf" for i in range(1, 3)},
    "final": "final",
}

# WC knockout matches are single-leg. Points double per round.
ROUND_POINTS: dict[str, int] = {
    "r32": 1, "r16": 2, "qf": 4, "sf": 8, "final": 16,
}  # fmt: skip

# Scoring opens the morning after each round wraps in the FIFA WC 2026 schedule.
ROUND_SCORING_OPEN_AT: dict[str, str] = {
    "r32": "2026-07-04T00:00:00+00:00",
    "r16": "2026-07-08T00:00:00+00:00",
    "qf": "2026-07-12T00:00:00+00:00",
    "sf": "2026-07-16T00:00:00+00:00",
    "final": "2026-07-20T00:00:00+00:00",
}

TEAM_ALIASES: dict[str, str] = {}
ROUND_STAGE: dict[str, str] = {
    "r32": "ROUND_OF_32",
    "r16": "LAST_16",
    "qf": "QUARTER_FINALS",
    "sf": "SEMI_FINALS",
    "final": "FINAL",
}


class BracketError(Exception):
    """Bracket domain validation error."""

    def __init__(self, message: str, status_code: int = 400):
        self.message = message
        self.status_code = status_code
        super().__init__(message)


@dataclass
class BracketService:
    db_path: str
    lock_at_iso: str | None = None
    tournament_slug: str = "wc-2026"
    tournament_name: str = "FIFA World Cup 2026"
    session_ttl_days: int = 60

    def __post_init__(self) -> None:
        self._lock = RLock()
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_db()
        self._seed_tournament()

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def backup(self) -> bytes:
        """The database as one consistent SQLite file, without the rebuildable API cache."""
        copy = sqlite3.connect(":memory:")
        try:
            with self._conn() as conn:
                conn.backup(copy)
            copy.execute("DROP TABLE IF EXISTS api_cache")
            copy.commit()
            copy.execute("VACUUM")
            return copy.serialize()
        finally:
            copy.close()

    def _init_db(self) -> None:
        schema = """
        CREATE TABLE IF NOT EXISTS participants (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            location TEXT NOT NULL,
            timezone TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tournaments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            lock_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY,
            participant_id INTEGER NOT NULL,
            tournament_id INTEGER NOT NULL,
            status TEXT NOT NULL,
            submitted_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(participant_id, tournament_id),
            FOREIGN KEY(participant_id) REFERENCES participants(id),
            FOREIGN KEY(tournament_id) REFERENCES tournaments(id)
        );

        CREATE TABLE IF NOT EXISTS picks (
            entry_id TEXT NOT NULL,
            match_id TEXT NOT NULL,
            winner_team TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY(entry_id, match_id),
            FOREIGN KEY(entry_id) REFERENCES entries(id)
        );

        CREATE TABLE IF NOT EXISTS match_results (
            tournament_id INTEGER NOT NULL,
            match_id TEXT NOT NULL,
            winner_team TEXT NOT NULL,
            decided_at TEXT NOT NULL,
            source TEXT NOT NULL,
            source_ref TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY(tournament_id, match_id),
            FOREIGN KEY(tournament_id) REFERENCES tournaments(id)
        );

        CREATE TABLE IF NOT EXISTS entry_scores (
            entry_id TEXT PRIMARY KEY,
            tournament_id INTEGER NOT NULL,
            correct_picks INTEGER NOT NULL,
            total_scored INTEGER NOT NULL,
            points INTEGER NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(entry_id) REFERENCES entries(id),
            FOREIGN KEY(tournament_id) REFERENCES tournaments(id)
        );

        CREATE TABLE IF NOT EXISTS entry_sessions (
            session_hash TEXT PRIMARY KEY,
            entry_id TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            FOREIGN KEY(entry_id) REFERENCES entries(id)
        );
        """
        with self._conn() as conn:
            conn.executescript(schema)
            columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(participants)").fetchall()
            }
            if "timezone" not in columns:
                conn.execute("ALTER TABLE participants ADD COLUMN timezone TEXT")

    def _seed_tournament(self) -> None:
        now = self._now_iso()
        with self._conn() as conn:
            existing = conn.execute(
                "SELECT id FROM tournaments WHERE slug = ?",
                (self.tournament_slug,),
            ).fetchone()
            if existing:
                if self.lock_at_iso:
                    conn.execute(
                        "UPDATE tournaments SET lock_at = ? WHERE id = ?",
                        (self.lock_at_iso, existing["id"]),
                    )
                return
            conn.execute(
                "INSERT INTO tournaments (slug, name, lock_at, created_at) VALUES (?, ?, ?, ?)",
                (self.tournament_slug, self.tournament_name, self.lock_at_iso, now),
            )

    def _now_iso(self) -> str:
        return datetime.now(UTC).isoformat()

    def _session_expiry_iso(self) -> str:
        return (datetime.now(UTC) + timedelta(days=max(self.session_ttl_days, 1))).isoformat()

    def _hash_session_token(self, token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def _normalize_email(self, email: str) -> str:
        value = email.strip().lower()
        if "@" not in value or "." not in value:
            raise BracketError("Please enter a valid email address.")
        return value

    def _guest_email(self) -> str:
        return f"{uuid4().hex[:12]}@guest.matchdayhuddle.local"

    def _default_display_name(self, email: str) -> str:
        local_part = email.split("@", 1)[0]
        normalized = re.sub(r"[^a-zA-Z0-9]+", " ", local_part).strip()
        if not normalized:
            return "Guest"
        compact = " ".join(normalized.split())[:36].strip()
        if not compact:
            return "Guest"
        return compact.title()

    def _normalize_timezone(self, tz_value: str | None) -> str | None:
        if tz_value is None:
            return None
        value = tz_value.strip()
        if not value:
            return None
        try:
            ZoneInfo(value)
        except Exception:
            raise BracketError("Invalid timezone.")
        return value

    def _canonical_team(self, team_name: str) -> str:
        team = team_name.strip()
        return TEAM_ALIASES.get(team, team)

    def _parse_iso_dt(self, value: str) -> datetime:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))

    def _get_tournament(self, conn: sqlite3.Connection, slug: str) -> sqlite3.Row:
        tournament = conn.execute(
            "SELECT id, slug, name, lock_at FROM tournaments WHERE slug = ?",
            (slug,),
        ).fetchone()
        if not tournament:
            raise BracketError(f"Tournament '{slug}' not found.", status_code=404)
        return tournament

    def _is_locked(self, lock_at: str | None) -> bool:
        if not lock_at:
            return False
        try:
            lock_dt = self._parse_iso_dt(lock_at)
        except ValueError:
            return False
        return datetime.now(UTC) >= lock_dt

    def _is_round_open(self, round_code: str, now_dt: datetime) -> bool:
        open_at = ROUND_SCORING_OPEN_AT.get(round_code)
        if not open_at:
            return True
        return now_dt >= self._parse_iso_dt(open_at)

    def _get_entry_id_for_session(
        self,
        conn: sqlite3.Connection,
        session_token: str | None,
        *,
        touch: bool = True,
    ) -> str | None:
        if not session_token:
            return None

        session_hash = self._hash_session_token(session_token)
        row = conn.execute(
            """
            SELECT entry_id, expires_at
            FROM entry_sessions
            WHERE session_hash = ?
            """,
            (session_hash,),
        ).fetchone()
        if not row:
            return None

        try:
            expires_at = self._parse_iso_dt(row["expires_at"])
        except ValueError:
            conn.execute("DELETE FROM entry_sessions WHERE session_hash = ?", (session_hash,))
            return None

        now_dt = datetime.now(UTC)
        if expires_at <= now_dt:
            conn.execute("DELETE FROM entry_sessions WHERE session_hash = ?", (session_hash,))
            return None

        if touch:
            now = self._now_iso()
            conn.execute(
                "UPDATE entry_sessions SET last_seen_at = ?, expires_at = ? WHERE session_hash = ?",
                (now, self._session_expiry_iso(), session_hash),
            )
        return row["entry_id"]

    def create_session(self, entry_id: str) -> str:
        token = secrets.token_urlsafe(32)
        session_hash = self._hash_session_token(token)
        now = self._now_iso()
        expires_at = self._session_expiry_iso()
        with self._lock:
            with self._conn() as conn:
                row = conn.execute("SELECT id FROM entries WHERE id = ?", (entry_id,)).fetchone()
                if not row:
                    raise BracketError("Entry not found.", status_code=404)
                conn.execute("DELETE FROM entry_sessions WHERE entry_id = ?", (entry_id,))
                conn.execute(
                    """
                    INSERT INTO entry_sessions (session_hash, entry_id, created_at, last_seen_at, expires_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (session_hash, entry_id, now, now, expires_at),
                )
        return token

    def clear_session(self, session_token: str | None) -> None:
        if not session_token:
            return
        session_hash = self._hash_session_token(session_token)
        with self._lock, self._conn() as conn:
            conn.execute("DELETE FROM entry_sessions WHERE session_hash = ?", (session_hash,))

    def get_entry_by_session(
        self, session_token: str | None, slug: str | None = None
    ) -> dict[str, Any]:
        with self._conn() as conn:
            entry_id = self._get_entry_id_for_session(conn, session_token)
            if not entry_id:
                raise BracketError("Bracket session not found.", status_code=404)

            row = conn.execute(
                """
                SELECT e.id, e.status, e.submitted_at, p.name, p.email, p.location, p.timezone, t.slug, t.lock_at
                FROM entries e
                JOIN participants p ON p.id = e.participant_id
                JOIN tournaments t ON t.id = e.tournament_id
                WHERE e.id = ?
                """,
                (entry_id,),
            ).fetchone()
            if not row:
                raise BracketError("Entry not found.", status_code=404)
            if slug and row["slug"] != slug:
                raise BracketError("Entry not found for this tournament.", status_code=404)

            picks_rows = conn.execute(
                "SELECT match_id, winner_team FROM picks WHERE entry_id = ?",
                (entry_id,),
            ).fetchall()

        picks = {pick["match_id"]: pick["winner_team"] for pick in picks_rows}
        return {
            "entry_id": row["id"],
            "status": row["status"],
            "submitted_at": row["submitted_at"],
            "participant": {
                "name": row["name"],
                "email": row["email"],
                "location": row["location"],
                "timezone": row["timezone"],
            },
            "tournament_slug": row["slug"],
            "is_locked": self._is_locked(row["lock_at"]),
            "picks": self._normalize_picks(picks),
            "required_picks": REQUIRED_PICKS,
        }

    def _resolve_teams(self, match_id: str, picks: dict[str, str]) -> tuple[str | None, str | None]:
        if match_id in BRACKET_MATCHES:
            match = BRACKET_MATCHES[match_id]
            return match["home"], match["away"]
        if match_id in BRACKET_FLOW:
            a, b = BRACKET_FLOW[match_id]
            return picks.get(a), picks.get(b)
        return None, None

    def _normalize_picks(self, picks: dict[str, str]) -> dict[str, str]:
        normalized = {
            k: v for k, v in picks.items() if k in MATCH_ORDER and isinstance(v, str) and v.strip()
        }
        for match_id in MATCH_ORDER:
            winner = normalized.get(match_id)
            if not winner:
                continue
            team_a, team_b = self._resolve_teams(match_id, normalized)
            if not team_a or not team_b:
                normalized.pop(match_id, None)
                continue
            if winner not in (team_a, team_b):
                normalized.pop(match_id, None)
        return normalized

    def _validate_full_bracket(self, picks: dict[str, str]) -> None:
        if len(picks) != REQUIRED_PICKS:
            raise BracketError("Please complete all matches before submitting.")
        for match_id in MATCH_ORDER:
            winner = picks.get(match_id)
            if not winner:
                raise BracketError("Please complete all matches before submitting.")
            team_a, team_b = self._resolve_teams(match_id, picks)
            if winner not in (team_a, team_b):
                raise BracketError("Picks are inconsistent. Review your bracket.")

    def _validate_result_winner(self, match_id: str, winner_team: str) -> str:
        winner = self._canonical_team(winner_team)
        if match_id not in MATCH_ORDER:
            raise BracketError(f"Unknown match id: {match_id}")
        if winner not in TEAM_IDS:
            raise BracketError(f"Unknown team for result: {winner}")
        if match_id in BRACKET_MATCHES:
            home = BRACKET_MATCHES[match_id]["home"]
            away = BRACKET_MATCHES[match_id]["away"]
            if winner not in (home, away):
                raise BracketError(f"Invalid winner '{winner}' for {match_id}.")
        return winner

    def _get_scorable_results(
        self, conn: sqlite3.Connection, tournament_id: int
    ) -> tuple[dict[str, str], dict[str, Any]]:
        rows = conn.execute(
            """
            SELECT match_id, winner_team, decided_at, source, source_ref
            FROM match_results
            WHERE tournament_id = ?
            """,
            (tournament_id,),
        ).fetchall()
        now_dt = datetime.now(UTC)
        scorable: dict[str, str] = {}
        open_rounds: dict[str, bool] = {}
        for round_code in ROUND_POINTS:
            open_rounds[round_code] = self._is_round_open(round_code, now_dt)

        for row in rows:
            match_id = row["match_id"]
            match_round = ROUND_BY_MATCH.get(match_id)
            if match_round and open_rounds.get(match_round, True):
                scorable[match_id] = row["winner_team"]

        available_points = sum(
            ROUND_POINTS[ROUND_BY_MATCH[m]] for m in scorable if m in ROUND_BY_MATCH
        )
        return scorable, {
            "results_recorded": len(rows),
            "results_scorable": len(scorable),
            "available_points": available_points,
            "rounds_open": open_rounds,
        }

    def get_config(self, slug: str) -> dict[str, Any]:
        with self._conn() as conn:
            tournament = self._get_tournament(conn, slug)
            is_locked = self._is_locked(tournament["lock_at"])
        return {
            "tournament_slug": tournament["slug"],
            "tournament_name": tournament["name"],
            "lock_at": tournament["lock_at"],
            "is_locked": is_locked,
            "required_picks": REQUIRED_PICKS,
            "matches": BRACKET_MATCHES,
            "flow": BRACKET_FLOW,
            "team_meta": TEAM_META,
            "match_order": MATCH_ORDER,
        }

    def create_or_get_entry(
        self,
        name: str | None,
        email: str | None,
        location: str | None,
        slug: str,
        timezone_name: str | None = None,
        session_token: str | None = None,
    ) -> dict[str, Any]:
        requested_name = (name or "").strip()
        requested_location = (location or "").strip()
        clean_email = (
            self._normalize_email(email) if email and email.strip() else self._guest_email()
        )
        clean_timezone = self._normalize_timezone(timezone_name)

        with self._lock:
            with self._conn() as conn:
                tournament = self._get_tournament(conn, slug)
                owned_entry_id = self._get_entry_id_for_session(conn, session_token)
                participant = conn.execute(
                    "SELECT id, name, location, timezone FROM participants WHERE email = ?",
                    (clean_email,),
                ).fetchone()
                if participant:
                    existing_entry = conn.execute(
                        """
                        SELECT id
                        FROM entries
                        WHERE participant_id = ? AND tournament_id = ?
                        """,
                        (participant["id"], tournament["id"]),
                    ).fetchone()
                    if existing_entry:
                        if owned_entry_id != existing_entry["id"]:
                            raise BracketError(
                                "An entry already exists for this email. Resume it from the original device.",
                                status_code=409,
                            )
                        return self.get_entry(existing_entry["id"])
                    participant_id = participant["id"]
                    final_name = (
                        participant["name"]
                        or requested_name
                        or self._default_display_name(clean_email)
                    )
                    final_location = participant["location"] or requested_location
                    final_timezone = participant["timezone"] or clean_timezone
                else:
                    now = self._now_iso()
                    final_name = requested_name or self._default_display_name(clean_email)
                    final_location = requested_location
                    final_timezone = clean_timezone
                    cursor = conn.execute(
                        "INSERT INTO participants (name, email, location, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (final_name, clean_email, final_location, final_timezone, now, now),
                    )
                    participant_id = cursor.lastrowid

                if self._is_locked(tournament["lock_at"]):
                    raise BracketError("Picks are locked for this tournament.")
                now = self._now_iso()
                entry_id = str(uuid4())
                conn.execute(
                    """
                    INSERT INTO entries (id, participant_id, tournament_id, status, submitted_at, created_at, updated_at)
                    VALUES (?, ?, ?, 'draft', NULL, ?, ?)
                    """,
                    (entry_id, participant_id, tournament["id"], now, now),
                )

        return self.get_entry(entry_id)

    def get_entry(self, entry_id: str) -> dict[str, Any]:
        with self._conn() as conn:
            row = conn.execute(
                """
                SELECT e.id, e.status, e.submitted_at, p.name, p.email, p.location, p.timezone, t.slug, t.lock_at
                FROM entries e
                JOIN participants p ON p.id = e.participant_id
                JOIN tournaments t ON t.id = e.tournament_id
                WHERE e.id = ?
                """,
                (entry_id,),
            ).fetchone()
            if not row:
                raise BracketError("Entry not found.", status_code=404)
            picks_rows = conn.execute(
                "SELECT match_id, winner_team FROM picks WHERE entry_id = ?",
                (entry_id,),
            ).fetchall()
        picks = {pick["match_id"]: pick["winner_team"] for pick in picks_rows}
        normalized = self._normalize_picks(picks)
        return {
            "entry_id": row["id"],
            "status": row["status"],
            "submitted_at": row["submitted_at"],
            "participant": {
                "name": row["name"],
                "email": row["email"],
                "location": row["location"],
                "timezone": row["timezone"],
            },
            "tournament_slug": row["slug"],
            "is_locked": self._is_locked(row["lock_at"]),
            "picks": normalized,
            "required_picks": REQUIRED_PICKS,
        }

    def _require_owned_entry(
        self,
        conn: sqlite3.Connection,
        entry_id: str,
        session_token: str | None,
    ) -> sqlite3.Row:
        owned_entry_id = self._get_entry_id_for_session(conn, session_token)
        if not owned_entry_id or owned_entry_id != entry_id:
            raise BracketError("Unauthorized", status_code=401)

        row = conn.execute(
            """
            SELECT e.id, e.status, t.lock_at
            FROM entries e
            JOIN tournaments t ON t.id = e.tournament_id
            WHERE e.id = ?
            """,
            (entry_id,),
        ).fetchone()
        if not row:
            raise BracketError("Entry not found.", status_code=404)
        return row

    def update_profile(
        self,
        session_token: str | None,
        *,
        name: str | None = None,
        location: str | None = None,
        timezone_name: str | None = None,
    ) -> dict[str, Any]:
        requested_name = (name or "").strip()
        requested_location = (location or "").strip()
        clean_timezone = (
            self._normalize_timezone(timezone_name) if timezone_name is not None else None
        )
        now = self._now_iso()

        with self._lock:
            with self._conn() as conn:
                entry_id = self._get_entry_id_for_session(conn, session_token)
                if not entry_id:
                    raise BracketError("Unauthorized", status_code=401)
                row = conn.execute(
                    """
                    SELECT e.status, t.lock_at, p.id AS participant_id, p.name, p.location, p.timezone
                    FROM entries e
                    JOIN participants p ON p.id = e.participant_id
                    JOIN tournaments t ON t.id = e.tournament_id
                    WHERE e.id = ?
                    """,
                    (entry_id,),
                ).fetchone()
                if not row:
                    raise BracketError("Entry not found.", status_code=404)
                if row["status"] == "submitted":
                    raise BracketError(
                        "This bracket is already submitted and can no longer be changed."
                    )
                if self._is_locked(row["lock_at"]):
                    raise BracketError("Picks are locked for this tournament.")

                next_name = requested_name or row["name"] or "Guest"
                next_location = (
                    requested_location if location is not None else (row["location"] or "")
                )
                next_timezone = clean_timezone if timezone_name is not None else row["timezone"]

                conn.execute(
                    """
                    UPDATE participants
                    SET name = ?, location = ?, timezone = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (next_name, next_location, next_timezone, now, row["participant_id"]),
                )

        return self.get_entry(entry_id)

    def save_picks(
        self, entry_id: str, picks: dict[str, str], session_token: str | None = None
    ) -> dict[str, Any]:
        now = self._now_iso()
        normalized = self._normalize_picks(picks)

        with self._lock:
            with self._conn() as conn:
                row = self._require_owned_entry(conn, entry_id, session_token)
                if row["status"] == "submitted":
                    raise BracketError(
                        "This bracket is already submitted and can no longer be changed."
                    )
                if self._is_locked(row["lock_at"]):
                    raise BracketError("Picks are locked for this tournament.")

                conn.execute("DELETE FROM picks WHERE entry_id = ?", (entry_id,))
                if normalized:
                    conn.executemany(
                        "INSERT INTO picks (entry_id, match_id, winner_team, updated_at) VALUES (?, ?, ?, ?)",
                        [
                            (entry_id, match_id, winner, now)
                            for match_id, winner in normalized.items()
                        ],
                    )
                conn.execute("UPDATE entries SET updated_at = ? WHERE id = ?", (now, entry_id))

        return {
            "entry_id": entry_id,
            "picks": normalized,
            "completed_picks": len(normalized),
            "required_picks": REQUIRED_PICKS,
        }

    def submit_entry(self, entry_id: str, session_token: str | None = None) -> dict[str, Any]:
        now = self._now_iso()
        with self._lock:
            with self._conn() as conn:
                row = self._require_owned_entry(conn, entry_id, session_token)
                if row["status"] == "submitted":
                    existing = conn.execute(
                        "SELECT submitted_at FROM entries WHERE id = ?",
                        (entry_id,),
                    ).fetchone()
                    return {
                        "entry_id": entry_id,
                        "status": "submitted",
                        "submitted_at": existing["submitted_at"],
                    }
                if self._is_locked(row["lock_at"]):
                    raise BracketError("Submission is locked for this tournament.")

                picks_rows = conn.execute(
                    "SELECT match_id, winner_team FROM picks WHERE entry_id = ?",
                    (entry_id,),
                ).fetchall()
                picks = {pick["match_id"]: pick["winner_team"] for pick in picks_rows}
                normalized = self._normalize_picks(picks)
                self._validate_full_bracket(normalized)

                conn.execute(
                    "UPDATE entries SET status = 'submitted', submitted_at = ?, updated_at = ? WHERE id = ?",
                    (now, now, entry_id),
                )
        return {"entry_id": entry_id, "status": "submitted", "submitted_at": now}

    def upsert_results(
        self,
        slug: str,
        results: dict[str, str],
        source: str = "manual",
        source_ref: str | None = None,
    ) -> dict[str, Any]:
        if not results:
            raise BracketError("At least one result is required.")
        now = self._now_iso()
        clean_source = source.strip() or "manual"

        validated: dict[str, str] = {}
        for match_id, winner in results.items():
            if not isinstance(winner, str):
                raise BracketError(f"Winner must be a string for {match_id}.")
            validated[match_id] = self._validate_result_winner(match_id, winner)

        with self._lock:
            with self._conn() as conn:
                tournament = self._get_tournament(conn, slug)
                tournament_id = tournament["id"]
                conn.executemany(
                    """
                    INSERT INTO match_results (tournament_id, match_id, winner_team, decided_at, source, source_ref, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(tournament_id, match_id)
                    DO UPDATE SET
                        winner_team = excluded.winner_team,
                        decided_at = excluded.decided_at,
                        source = excluded.source,
                        source_ref = excluded.source_ref,
                        updated_at = excluded.updated_at
                    """,
                    [
                        (tournament_id, match_id, winner, now, clean_source, source_ref, now)
                        for match_id, winner in validated.items()
                    ],
                )
                score_summary = self._recompute_scores_for_tournament(conn, tournament_id)

        return {
            "tournament_slug": slug,
            "updated_results": len(validated),
            "score_summary": score_summary,
        }

    def get_results(self, slug: str) -> dict[str, Any]:
        with self._conn() as conn:
            tournament = self._get_tournament(conn, slug)
            tournament_id = tournament["id"]
            rows = conn.execute(
                """
                SELECT match_id, winner_team, decided_at, source, source_ref, updated_at
                FROM match_results
                WHERE tournament_id = ?
                """,
                (tournament_id,),
            ).fetchall()
            by_match = {row["match_id"]: dict(row) for row in rows}
            _, scoring_meta = self._get_scorable_results(conn, tournament_id)

        ordered_results = [by_match[m] for m in MATCH_ORDER if m in by_match]
        return {
            "tournament_slug": slug,
            "results": ordered_results,
            "scoring": scoring_meta,
        }

    def _recompute_scores_for_tournament(
        self, conn: sqlite3.Connection, tournament_id: int
    ) -> dict[str, Any]:
        now = self._now_iso()
        scorable_results, scoring_meta = self._get_scorable_results(conn, tournament_id)

        submitted_entries = conn.execute(
            """
            SELECT id
            FROM entries
            WHERE tournament_id = ? AND status = 'submitted'
            """,
            (tournament_id,),
        ).fetchall()
        submitted_entry_ids = [row["id"] for row in submitted_entries]

        conn.execute("DELETE FROM entry_scores WHERE tournament_id = ?", (tournament_id,))
        if not submitted_entry_ids:
            return {
                **scoring_meta,
                "scored_entries": 0,
            }

        picks_rows = conn.execute(
            """
            SELECT p.entry_id, p.match_id, p.winner_team
            FROM picks p
            JOIN entries e ON e.id = p.entry_id
            WHERE e.tournament_id = ? AND e.status = 'submitted'
            """,
            (tournament_id,),
        ).fetchall()
        picks_by_entry: dict[str, dict[str, str]] = {
            entry_id: {} for entry_id in submitted_entry_ids
        }
        for row in picks_rows:
            picks_by_entry[row["entry_id"]][row["match_id"]] = row["winner_team"]

        score_rows = []
        for entry_id in submitted_entry_ids:
            picks = picks_by_entry.get(entry_id, {})
            correct = 0
            points = 0
            for match_id, winner in scorable_results.items():
                if picks.get(match_id) == winner:
                    correct += 1
                    points += ROUND_POINTS[ROUND_BY_MATCH[match_id]]
            score_rows.append(
                (entry_id, tournament_id, correct, len(scorable_results), points, now)
            )

        conn.executemany(
            """
            INSERT INTO entry_scores (entry_id, tournament_id, correct_picks, total_scored, points, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            score_rows,
        )
        return {
            **scoring_meta,
            "scored_entries": len(score_rows),
        }

    def get_leaderboard(self, slug: str, limit: int = 100) -> dict[str, Any]:
        safe_limit = min(max(limit, 1), 500)
        with self._lock, self._conn() as conn:
            tournament = self._get_tournament(conn, slug)
            tournament_id = tournament["id"]
            scoring_meta = self._recompute_scores_for_tournament(conn, tournament_id)

            counts_row = conn.execute(
                """
                    SELECT
                      COUNT(*) AS total_entries,
                      SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS submitted_entries
                    FROM entries
                    WHERE tournament_id = ?
                    """,
                (tournament_id,),
            ).fetchone()
            total_entries = int(counts_row["total_entries"] or 0)
            submitted_entries = int(counts_row["submitted_entries"] or 0)

            champion_rows = conn.execute(
                """
                    SELECT p.winner_team, COUNT(*) AS picks_count
                    FROM picks p
                    JOIN entries e ON e.id = p.entry_id
                    WHERE e.tournament_id = ? AND e.status = 'submitted' AND p.match_id = 'final'
                    GROUP BY p.winner_team
                    ORDER BY picks_count DESC, p.winner_team ASC
                    """,
                (tournament_id,),
            ).fetchall()

            leaderboard_rows = conn.execute(
                """
                    SELECT
                        e.id AS entry_id,
                        p.name,
                        p.location,
                        e.submitted_at,
                        COALESCE(s.correct_picks, 0) AS correct_picks,
                        COALESCE(s.total_scored, 0) AS total_scored,
                        COALESCE(s.points, 0) AS points
                    FROM entries e
                    JOIN participants p ON p.id = e.participant_id
                    LEFT JOIN entry_scores s ON s.entry_id = e.id
                    WHERE e.tournament_id = ? AND e.status = 'submitted'
                    ORDER BY points DESC, correct_picks DESC, e.submitted_at ASC
                    LIMIT ?
                    """,
                (tournament_id, safe_limit),
            ).fetchall()

        champion_distribution = []
        for row in champion_rows:
            count = int(row["picks_count"])
            percentage = (count / submitted_entries * 100.0) if submitted_entries else 0.0
            champion_distribution.append(
                {
                    "team": row["winner_team"],
                    "count": count,
                    "percentage": round(percentage, 1),
                }
            )

        leaderboard = []
        for idx, row in enumerate(leaderboard_rows, start=1):
            leaderboard.append(
                {
                    "rank": idx,
                    "entry_id": row["entry_id"],
                    "name": row["name"],
                    "location": row["location"],
                    "submitted_at": row["submitted_at"],
                    "correct_picks": int(row["correct_picks"]),
                    "total_scored": int(row["total_scored"]),
                    "points": int(row["points"]),
                }
            )

        return {
            "tournament_slug": slug,
            "participants": {
                "total_entries": total_entries,
                "submitted_entries": submitted_entries,
            },
            "champion_pick_distribution": champion_distribution,
            "scoring": scoring_meta,
            "leaderboard": leaderboard,
        }
