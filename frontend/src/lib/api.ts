import type { ClubMatch } from "@/lib/clubs";
import { Article, Fixture, League, Standing } from "@/types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

interface RequestOptions {
  signal?: AbortSignal;
}

async function throwApiError(res: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const body = await res.json();
    if (typeof body?.detail === "string" && body.detail.trim()) {
      message = body.detail;
    }
  } catch {
    // Ignore JSON parse errors and use fallback
  }
  throw new Error(message);
}

export async function getNews(
  limit = 10,
  competition?: string,
  search?: string,
  options?: RequestOptions,
): Promise<{ articles: Article[]; count: number }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (competition) {
    params.set("competition", competition);
  }
  if (search) {
    params.set("search", search);
  }
  const res = await fetch(`${API_BASE}/api/news?${params}`, {
    signal: options?.signal,
    next: { revalidate: 60 },
  });
  if (!res.ok) {
    throw new Error("Failed to fetch news");
  }
  return res.json();
}

export async function getTransfers(
  limit = 10,
  options?: RequestOptions,
): Promise<{ articles: Article[]; count: number }> {
  const res = await fetch(`${API_BASE}/api/transfers?limit=${limit}`, {
    signal: options?.signal,
    next: { revalidate: 60 },
  });
  if (!res.ok) {
    throw new Error("Failed to fetch transfers");
  }
  return res.json();
}

export interface NewsFeeds {
  news: Article[];
  transfers: Article[];
  injuries: Article[];
}

export async function getNewsFeeds(
  options?: RequestOptions,
): Promise<NewsFeeds> {
  const [news, transfers, injuries] = await Promise.all([
    getNews(25, undefined, undefined, options),
    getTransfers(20, options),
    getNews(15, undefined, "injur", options),
  ]);
  // Several feeds can be empty or down without the API calling it an outage.
  if (news.articles.length === 0) {
    throw new Error("No news available");
  }
  return {
    news: news.articles,
    transfers: transfers.articles,
    injuries: injuries.articles,
  };
}

export interface Scorer {
  player_id: number;
  player_name: string;
  team: string;
  team_id: number;
  goals: number;
  assists: number | null;
  played_matches: number;
}

export interface DashboardPayload {
  league: string;
  competition: string;
  standings: Standing[];
  live_fixtures: Fixture[];
  recent_fixtures: Fixture[];
  upcoming_fixtures: Fixture[];
  scorers: Scorer[];
  news: Article[];
  stale: boolean;
}

export type LeagueFixture = Fixture & { league: League };

export interface AllMatches {
  matches: LeagueFixture[];
  stale: boolean;
}

export interface BracketConfig {
  tournament_slug: string;
  tournament_name: string;
  lock_at: string | null;
  is_locked: boolean;
  required_picks: number;
  matches: Record<string, { home: string; away: string; id: string }>;
  flow: Record<string, [string, string]>;
  team_meta: Record<string, { tla: string; crest: string }>;
  match_order: string[];
}

export interface BracketEntry {
  entry_id: string;
  status: "draft" | "submitted";
  submitted_at: string | null;
  participant: {
    name: string;
    email: string;
    location: string;
    timezone?: string | null;
  };
  tournament_slug: string;
  is_locked: boolean;
  picks: Record<string, string>;
  required_picks: number;
}

export interface BracketChampionPick {
  team: string;
  count: number;
  percentage: number;
}

export interface BracketLeaderboardRow {
  rank: number;
  entry_id: string;
  name: string;
  location: string;
  submitted_at: string;
  correct_picks: number;
  total_scored: number;
  points: number;
}

export interface BracketLeaderboardPayload {
  tournament_slug: string;
  participants: {
    total_entries: number;
    submitted_entries: number;
  };
  champion_pick_distribution: BracketChampionPick[];
  scoring: {
    results_recorded: number;
    results_scorable: number;
    available_points: number;
    rounds_open: Record<string, boolean>;
    scored_entries: number;
  };
  leaderboard: BracketLeaderboardRow[];
}

export async function getDashboard(
  league: string,
  options?: RequestOptions,
): Promise<DashboardPayload> {
  const params = new URLSearchParams({ league });
  const res = await fetch(`${API_BASE}/api/dashboard?${params}`, {
    signal: options?.signal,
    next: { revalidate: 60 },
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch dashboard data");
  }
  return res.json();
}

export async function getAllMatches(
  options?: RequestOptions,
): Promise<AllMatches> {
  const res = await fetch(`${API_BASE}/api/matches`, {
    signal: options?.signal,
    next: { revalidate: 60 },
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch matches");
  }
  return res.json();
}

export async function getBracketConfig(
  tournamentSlug = "wc-2026",
): Promise<BracketConfig> {
  const params = new URLSearchParams({ tournament_slug: tournamentSlug });
  const res = await fetch(`${API_BASE}/api/bracket/config?${params}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch bracket config");
  }
  return res.json();
}

export async function createBracketEntry(payload: {
  name?: string;
  email?: string;
  location?: string;
  timezone?: string;
  tournament_slug?: string;
}): Promise<BracketEntry> {
  const res = await fetch(`${API_BASE}/api/bracket/entry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to create bracket entry");
  }
  return res.json();
}

export async function getMyBracketEntry(
  tournamentSlug = "wc-2026",
): Promise<BracketEntry> {
  const params = new URLSearchParams({ tournament_slug: tournamentSlug });
  const res = await fetch(`${API_BASE}/api/bracket/me?${params}`, {
    cache: "no-store",
    credentials: "include",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch bracket entry");
  }
  return res.json();
}

export async function updateBracketProfile(payload: {
  name?: string;
  location?: string;
  timezone?: string;
}): Promise<BracketEntry> {
  const res = await fetch(`${API_BASE}/api/bracket/me/profile`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to update bracket profile");
  }
  return res.json();
}

export async function saveBracketPicks(picks: Record<string, string>): Promise<{
  entry_id: string;
  picks: Record<string, string>;
  completed_picks: number;
  required_picks: number;
}> {
  const res = await fetch(`${API_BASE}/api/bracket/me/picks`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ picks }),
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to save picks");
  }
  return res.json();
}

export async function submitBracket(): Promise<{
  entry_id: string;
  status: "submitted";
  submitted_at: string;
}> {
  const res = await fetch(`${API_BASE}/api/bracket/me/submit`, {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to submit bracket");
  }
  return res.json();
}

export async function clearBracketSession(): Promise<void> {
  const res = await fetch(`${API_BASE}/api/bracket/session`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to clear bracket session");
  }
}

export interface BracketResultsPayload {
  tournament_slug: string;
  results: { match_id: string; winner_team: string }[];
}

export async function getBracketResults(
  tournamentSlug = "wc-2026",
): Promise<BracketResultsPayload> {
  const params = new URLSearchParams({ tournament_slug: tournamentSlug });
  const res = await fetch(`${API_BASE}/api/bracket/results?${params}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch bracket results");
  }
  return res.json();
}

export async function getBracketLeaderboard(
  tournamentSlug = "wc-2026",
  limit = 100,
): Promise<BracketLeaderboardPayload> {
  const params = new URLSearchParams({
    tournament_slug: tournamentSlug,
    limit: String(limit),
  });
  const res = await fetch(`${API_BASE}/api/bracket/leaderboard?${params}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch leaderboard");
  }
  return res.json();
}

export interface MatchSide {
  id: number;
  name: string;
  crest: string | null;
  position: number | null;
  points: number | null;
  recent: ClubMatch[];
}

export interface MatchDetail {
  id: number;
  status: string;
  minute: number | null;
  utc_date: string;
  competition: string | null;
  matchday: number | null;
  stage: string | null;
  referee: string | null;
  home_team: MatchSide;
  away_team: MatchSide;
  score: {
    full_time: { home: number | null; away: number | null };
    half_time: { home: number | null; away: number | null };
    penalties: { home: number | null; away: number | null } | null;
    duration: string | null;
  };
  head_to_head: ClubMatch[];
}

export async function getMatchDetail(
  matchId: number,
  options?: RequestOptions,
): Promise<MatchDetail> {
  const res = await fetch(`${API_BASE}/api/match/${matchId}`, {
    signal: options?.signal,
    cache: "no-store",
  });
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch match detail");
  }
  return res.json();
}

export interface Club {
  id: number;
  name: string;
  crest: string;
  venue: string;
  founded: number;
  coach: string | null;
  squad: {
    id: number;
    name: string;
    position: string;
    nationality: string;
    shirtNumber: number | null;
  }[];
  stale?: boolean;
}

export interface ClubMatches {
  recent: ClubMatch[];
  upcoming: ClubMatch[];
  isStale: boolean;
}

// Null when the club doesn't exist. `matches` is null when only they failed to load.
export async function getClub(
  teamId: number,
  options?: RequestOptions,
): Promise<{ team: Club; matches: ClubMatches | null } | null> {
  const [teamRes, matches] = await Promise.all([
    fetch(`${API_BASE}/api/team/${teamId}`, options),
    getClubMatches(teamId, options).catch(() => null),
  ]);
  if (teamRes.status === 404) {
    return null;
  }
  if (!teamRes.ok) {
    await throwApiError(teamRes, "Failed to fetch club");
  }
  return { team: await teamRes.json(), matches };
}

async function getClubMatches(
  teamId: number,
  options?: RequestOptions,
): Promise<ClubMatches> {
  const res = await fetch(
    `${API_BASE}/api/team/${teamId}/matches?limit=10`,
    options,
  );
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch club matches");
  }
  const { matches, upcoming, stale } = await res.json();
  return {
    recent: matches ?? [],
    upcoming: upcoming ?? [],
    isStale: stale ?? false,
  };
}

export interface SeasonStat {
  competition: string;
  team: string;
  team_id: number;
  goals: number | null;
  assists: number | null;
  played_matches: number | null;
  stale?: boolean;
}

export interface Player {
  id: number;
  name: string;
  dateOfBirth: string;
  nationality: string;
  position: string;
  shirtNumber: number | null;
  currentTeam: { id: number; name: string } | null;
  seasonStats: SeasonStat[];
  // True when a scorer list failed to load, so season stats may be missing.
  isPartial?: boolean;
  stale?: boolean;
}

// Null when the player doesn't exist.
export async function getPlayer(
  playerId: number,
  options?: RequestOptions,
): Promise<Player | null> {
  const res = await fetch(`${API_BASE}/api/player/${playerId}`, options);
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    await throwApiError(res, "Failed to fetch player");
  }
  return res.json();
}

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatContext {
  page?: string;
  league?: string;
  team?: string;
  player?: string;
}

export interface StreamChatHandlers {
  context?: ChatContext;
  onDelta: (chunk: string) => void;
  onStatus?: (tool: string | null) => void;
  onDone?: () => void;
  signal?: AbortSignal;
}

export async function streamChat(
  messages: ChatMessage[],
  { context, onDelta, onStatus, onDone, signal }: StreamChatHandlers,
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ messages, context }),
    signal,
  });
  if (!res.ok || !res.body) {
    await throwApiError(res, "Failed to reach chat service");
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let separatorIdx = buffer.indexOf("\n\n");
    while (separatorIdx !== -1) {
      const rawEvent = buffer.slice(0, separatorIdx);
      buffer = buffer.slice(separatorIdx + 2);
      separatorIdx = buffer.indexOf("\n\n");

      const dataLine = rawEvent
        .split("\n")
        .find((line) => line.startsWith("data:"));
      if (!dataLine) {
        continue;
      }

      const payload = dataLine.slice(5).trim();
      if (!payload) {
        continue;
      }

      let parsed:
        | { type: "delta"; content: string }
        | { type: "status"; tool?: string | null }
        | { type: "done" }
        | { type: "error"; message: string };
      try {
        parsed = JSON.parse(payload);
      } catch {
        // Ignore malformed events; the stream protocol guarantees JSON payloads.
        continue;
      }
      if (parsed.type === "delta") {
        onDelta(parsed.content);
      } else if (parsed.type === "status") {
        onStatus?.(parsed.tool ?? null);
      } else if (parsed.type === "done") {
        onDone?.();
      } else if (parsed.type === "error") {
        await reader.cancel();
        throw new Error(parsed.message);
      }
    }
  }
}

export interface DigestPayload {
  date: string;
  brief_markdown: string | null;
}

export async function getLatestDigest(
  options?: RequestOptions,
): Promise<DigestPayload | null> {
  const res = await fetch(`${API_BASE}/api/digests/latest`, {
    signal: options?.signal,
    next: { revalidate: 300 },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Digest fetch failed: ${res.status}`);
  }
  return res.json();
}
