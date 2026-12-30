"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useDetailsDrawer } from "@/components/DetailsDrawer";
import { Fixtures } from "@/components/Fixtures";
import { Leaderboard } from "@/components/Leaderboard";
import { NewsCard } from "@/components/NewsCard";
import { Standings } from "@/components/Standings";
import { StaleNotice } from "@/components/StatusMessage";
import { useRegisterPageContext } from "@/lib/PageContext";
import { DashboardPayload, getDashboard } from "@/lib/api";
import { cn } from "@/lib/cn";
import { statusLabel } from "@/lib/matches";
import { leagueName } from "@/lib/metadata";
import { LEAGUES, League } from "@/types";
import { Fixture } from "@/types";

const RATE_LIMIT_RETRY_SECONDS = 15;
const POLL_MS = 60_000;
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

interface Props {
  league: League;
  initialData: DashboardPayload | null;
}

export function StandingsClient({ league, initialData }: Props) {
  useRegisterPageContext("standings:league", { league });
  const [data, setData] = useState<DashboardPayload | null>(initialData);
  const [loading, setLoading] = useState(initialData === null);
  const [error, setError] = useState<string | null>(null);
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const { openClub, openPlayer, openMatch, drawer } = useDetailsDrawer();
  const [fixtureSearch, setFixtureSearch] = useState("");
  const [matchTab, setMatchTab] = useState<MatchTab>("results");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const skipFirstFetch = useRef(initialData !== null); // skip mount fetch if server gave us data
  // Bumped by each foreground fetch; a response from an older request is dropped.
  const latestRequest = useRef(0);

  const fetchData = useCallback(
    async (selectedLeague: League, showLoading = true) => {
      const request = showLoading
        ? ++latestRequest.current
        : latestRequest.current;
      if (showLoading) {
        setLoading(true);
        setError(null);
        setRetryIn(null);
      }
      try {
        const result = await getDashboard(selectedLeague);
        if (request !== latestRequest.current) {
          return;
        }
        setData(result);
        setError(null);
        setRetryIn(null);
      } catch (err) {
        if (!showLoading || request !== latestRequest.current) {
          return;
        } // silent on background polls and superseded requests
        const msg = err instanceof Error ? err.message : "Failed to load data.";
        setError(msg);
        if (msg.toLowerCase().includes("rate limit")) {
          setRetryIn(RATE_LIMIT_RETRY_SECONDS);
        }
      } finally {
        if (showLoading && request === latestRequest.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  // Fetch on league change; skip very first render if server pre-populated data
  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    fetchData(league);
  }, [league, fetchData]);

  useEffect(() => {
    if (retryIn === null) {
      return;
    }
    const timer = setTimeout(() => {
      if (retryIn <= 1) {
        fetchData(league);
      } else {
        setRetryIn(retryIn - 1);
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [retryIn, league, fetchData]);

  // Live updates: SSE-primary with polling fallback.
  // SSE pushes data every 30s from the backend cache. If the connection drops or
  // the browser/proxy doesn't support persistent SSE, polling takes over at 60s.
  useEffect(() => {
    let es: EventSource | null = null;
    let pollId: ReturnType<typeof setInterval> | null = null;

    const poll = () => {
      if (document.visibilityState === "visible") {
        fetchData(league, false);
      }
    };

    const startPolling = () => {
      if (pollId !== null) {
        return;
      }
      poll();
      pollId = setInterval(poll, POLL_MS);
      document.addEventListener("visibilitychange", poll);
    };

    const stopPolling = () => {
      if (pollId !== null) {
        clearInterval(pollId);
        pollId = null;
        document.removeEventListener("visibilitychange", poll);
      }
    };

    try {
      es = new EventSource(`${API_BASE}/api/events?league=${league}`);
      es.onmessage = (e) => {
        try {
          setData(JSON.parse(e.data) as DashboardPayload);
        } catch {
          /* ignore malformed */
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling(); // SSE unavailable — fall back to polling
      };
    } catch {
      startPolling(); // EventSource not supported — fall back to polling
    }

    return () => {
      es?.close();
      stopPolling();
    };
  }, [league, fetchData]);

  const liveFixtures = useMemo(() => data?.live_fixtures ?? [], [data]);
  const matchLists: Record<MatchTab, Fixture[]> = {
    results: [...liveFixtures, ...(data?.recent_fixtures ?? [])],
    upcoming: data?.upcoming_fixtures ?? [],
  };
  const query = fixtureSearch.trim();
  const isSearchShown = isSearchOpen || query !== "";
  const closeSearch = () => {
    setFixtureSearch("");
    setIsSearchOpen(false);
    searchButtonRef.current?.focus();
  };

  // Rotate tab title through live scores every 4s; revert when nothing is live
  useEffect(() => {
    if (liveFixtures.length === 0) {
      return;
    }
    const pageTitle = document.title;
    let shown = "";
    let idx = 0;
    const tick = () => {
      const f = liveFixtures[idx % liveFixtures.length];
      const home = f.home_team?.split(" ").pop() ?? f.home_team ?? "?";
      const away = f.away_team?.split(" ").pop() ?? f.away_team ?? "?";
      const score = `${f.home_score ?? 0}–${f.away_score ?? 0}`;
      shown = `${home} ${score} ${away} • ${statusLabel(f.status)}`;
      document.title = shown;
      idx += 1;
    };
    tick();
    const id = setInterval(tick, 4000);
    return () => {
      clearInterval(id);
      // After a navigation the title already belongs to the next page.
      if (document.title === shown) {
        document.title = pageTitle;
      }
    };
  }, [liveFixtures]);

  return (
    <div className="max-w-360 mx-auto">
      <h1 className="sr-only">{leagueName(league)}</h1>
      {error && !data && (
        <div className="text-center py-16 text-gray-400">
          <div className="text-3xl mb-3">⚠️</div>
          <p className="mb-4">{error}</p>
          {retryIn !== null ? (
            <p className="text-sm text-slate-500">Retrying in {retryIn}s…</p>
          ) : (
            <button
              onClick={() => fetchData(league)}
              className="text-sm px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-lg transition"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {(!error || data) && (
        <>
          {error && data && (
            <div className="mt-2 px-4 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-300 text-xs flex items-center justify-between gap-4">
              <span>{error}</span>
              {retryIn !== null ? (
                <span className="text-amber-400/70 shrink-0">
                  Retrying in {retryIn}s…
                </span>
              ) : (
                <button
                  onClick={() => fetchData(league)}
                  className="shrink-0 px-3 py-1 bg-amber-500/20 hover:bg-amber-500/30 rounded-sm transition"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          {!error && data?.stale && (
            <div className="mt-2">
              <StaleNotice />
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-2">
            <div className="lg:col-span-1 lg:h-[700px]">
              <Standings
                standings={data?.standings ?? []}
                loading={loading}
                league={league}
                fullHeight
                onClubClick={openClub}
              />
            </div>

            <div className="lg:col-span-1 lg:h-[700px]">
              <Fixtures
                header={
                  <>
                    <h3 className="sr-only">Matches</h3>
                    <MatchTabs active={matchTab} onSelect={setMatchTab} />
                    <button
                      ref={searchButtonRef}
                      type="button"
                      aria-label="Search teams"
                      aria-expanded={isSearchShown}
                      aria-controls="fixture-search"
                      onClick={() =>
                        isSearchShown ? closeSearch() : setIsSearchOpen(true)
                      }
                      className={cn(
                        "grid h-7 w-7 shrink-0 place-items-center rounded-full transition hover:bg-white/10 hover:text-white",
                        isSearchShown
                          ? "bg-white/10 text-white"
                          : "text-slate-400",
                      )}
                    >
                      <SearchIcon className="h-3.5 w-3.5" />
                    </button>
                  </>
                }
                toolbar={
                  isSearchShown && (
                    <div className="relative mb-3 shrink-0">
                      <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                      <input
                        id="fixture-search"
                        autoFocus
                        type="search"
                        aria-label="Find a team"
                        placeholder="Find a team…"
                        value={fixtureSearch}
                        onChange={(e) => setFixtureSearch(e.target.value)}
                        onKeyDown={(e) => e.key === "Escape" && closeSearch()}
                        className="h-8 w-full rounded-lg border border-white/10 bg-white/5 pl-9 pr-8 text-xs text-slate-200 placeholder-slate-500 transition focus:border-violet-500/50 focus:outline-hidden [&::-webkit-search-cancel-button]:hidden"
                      />
                      <button
                        type="button"
                        aria-label="Clear and close search"
                        onClick={closeSearch}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 transition hover:text-white"
                      >
                        ✕
                      </button>
                    </div>
                  )
                }
                emptyText={query ? `No matches for “${query}”` : undefined}
                fixtures={filterFixtures(matchLists[matchTab], query)}
                loading={loading}
                onMatchClick={openMatch}
              />
            </div>

            <div className="lg:col-span-1 flex flex-col gap-4 lg:h-[700px]">
              <div className="flex-55 min-h-0">
                <Leaderboard
                  scorers={(data?.scorers ?? []).slice(0, 10)}
                  loading={loading}
                  title="Top Scorers"
                  fullHeight
                  onPlayerClick={openPlayer}
                />
              </div>
              <div className="flex-45 min-h-0">
                <NewsCard
                  articles={data?.news ?? []}
                  loading={loading}
                  title={`${LEAGUES.find((l) => l.id === league)?.name ?? "Latest"} News`}
                  fullHeight
                />
              </div>
            </div>
          </div>
        </>
      )}

      {drawer}
    </div>
  );
}

function filterFixtures(fixtures: Fixture[], query: string): Fixture[] {
  if (!query.trim()) {
    return fixtures;
  }
  const q = query.toLowerCase();
  return fixtures.filter(
    (f) =>
      f.home_team?.toLowerCase().includes(q) ||
      f.away_team?.toLowerCase().includes(q),
  );
}

function SearchIcon({ className }: { className: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z"
      />
    </svg>
  );
}

type MatchTab = "results" | "upcoming";

const MATCH_TABS: { id: MatchTab; label: string }[] = [
  { id: "results", label: "Results" },
  { id: "upcoming", label: "Upcoming" },
];

function MatchTabs({
  active,
  onSelect,
}: {
  active: MatchTab;
  onSelect: (tab: MatchTab) => void;
}) {
  return (
    <span role="group" aria-label="Match lists" className="flex gap-1">
      {MATCH_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-pressed={t.id === active}
          onClick={() => onSelect(t.id)}
          className={cn(
            "rounded-full px-3 py-1 text-xs font-semibold transition",
            t.id === active
              ? "bg-accent-500/25 text-white ring-1 ring-accent-400/40"
              : "text-slate-400 hover:bg-white/5 hover:text-white",
          )}
        >
          {t.label}
        </button>
      ))}
    </span>
  );
}
