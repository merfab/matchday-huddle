"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import Link from "next/link";

import { useDetailsDrawer } from "@/components/DetailsDrawer";
import { FixtureRow, useTimeZone } from "@/components/Fixtures";
import { StaleNotice, TryAgain } from "@/components/StatusMessage";
import { type AllMatches, getAllMatches } from "@/lib/api";
import { useNow } from "@/lib/clock";
import { cn } from "@/lib/cn";
import { useFavouriteClub } from "@/lib/favouriteClub";
import {
  type MatchDay,
  byLiveThenKickoff,
  clubMatch,
  groupMatchDays,
  openingDay,
} from "@/lib/matchDays";
import { leagueName } from "@/lib/metadata";
import { getDisplayName } from "@/lib/teamNames";
import { getTimeZoneShortLabel } from "@/lib/timezone";
import { LEAGUES } from "@/types";

const REFRESH_MS = 60_000;
const PANEL_HEADER =
  "flex items-baseline gap-2 border-b border-white/10 bg-accent-500/10 px-4 py-2.5 text-xs text-slate-400";

export function MatchesClient({
  initialData,
}: {
  initialData: AllMatches | null;
}) {
  const [data, setData] = useState(initialData);
  const [hasFailed, setHasFailed] = useState(false);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const isRefreshing = useRef(false);
  const { openMatch, drawer } = useDetailsDrawer();
  const timeZone = useTimeZone() ?? "UTC";
  const now = useNow();
  const favourite = useFavouriteClub();

  const refresh = async () => {
    if (document.visibilityState !== "visible" || isRefreshing.current) {
      return;
    }
    isRefreshing.current = true;
    try {
      setData(await getAllMatches({ signal: AbortSignal.timeout(30_000) }));
      setHasFailed(false);
    } catch (error) {
      console.error("Matches refresh failed:", error);
      setHasFailed(true);
    } finally {
      isRefreshing.current = false;
    }
  };
  const onRefresh = useEffectEvent(refresh);

  useEffect(() => {
    const refreshNow = () => onRefresh();
    refreshNow();
    const timer = setInterval(refreshNow, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshNow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshNow);
    };
  }, []);

  // Which day is "today" is only known in the browser, so the server sends the outline.
  const days =
    data && now !== null ? groupMatchDays(data.matches, timeZone, now) : null;
  const day =
    days && (days.find((d) => d.key === pickedDay) ?? openingDay(days));
  const own = days && favourite && clubMatch(days, favourite.id);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="sr-only">Matches</h1>
      {data && (hasFailed || data.stale) && <StaleNotice />}

      {!data && hasFailed ? (
        <p className="py-16 text-center text-sm text-slate-400">
          Couldn&apos;t load the matches.{" "}
          <TryAgain
            onClick={() => {
              setHasFailed(false);
              refresh();
            }}
          />
        </p>
      ) : !days || !day ? (
        <div className="space-y-4" role="status" aria-label="Loading matches">
          <div className="h-8 w-64 animate-pulse rounded-full bg-white/5" />
          <div className="h-64 animate-pulse rounded-xl bg-white/5" />
        </div>
      ) : (
        <>
          {favourite ? (
            <section className="panel-surface overflow-hidden">
              <div className={PANEL_HEADER}>
                <h2 className="text-sm font-semibold text-white">
                  <Link
                    href={`/club/${favourite.id}`}
                    className="hover:text-accent-200"
                  >
                    {getDisplayName(favourite.name)}
                  </Link>
                </h2>
                {own && (
                  <span className="ml-auto text-right">
                    {own.label}
                    {own.match.status === "TIMED" &&
                      ` · ${getTimeZoneShortLabel(timeZone, new Date(own.match.date))}`}
                  </span>
                )}
              </div>
              {own ? (
                <FixtureRow
                  match={own.match}
                  timeZone={timeZone}
                  isFlat
                  onMatchClick={openMatch}
                />
              ) : (
                <p className="p-4 text-center text-sm text-slate-400">
                  No match this week in the leagues we cover.
                </p>
              )}
            </section>
          ) : (
            <p className="text-xs text-slate-400">
              Tap the star on any club to see its matches first here.
            </p>
          )}

          <div
            role="group"
            aria-label="Days"
            className="flex gap-1 overflow-x-auto scrollbar-thin p-1"
          >
            {days.map((d) => (
              <button
                key={d.key}
                type="button"
                aria-pressed={d === day}
                onClick={() => setPickedDay(d.key)}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition",
                  d === day
                    ? "bg-accent-500/25 text-white ring-1 ring-accent-400/40"
                    : "text-slate-400 hover:bg-white/5 hover:text-white",
                )}
              >
                {d.label}
              </button>
            ))}
          </div>

          {days.slice(days.indexOf(day)).map((d) => (
            <DayPanel
              key={d.key}
              day={d}
              timeZone={timeZone}
              onMatchClick={openMatch}
            />
          ))}
        </>
      )}
      {drawer}
    </div>
  );
}

function DayPanel({
  day,
  timeZone,
  onMatchClick,
}: {
  day: MatchDay<AllMatches["matches"][number]>;
  timeZone: string;
  onMatchClick: (id: number) => void;
}) {
  const count = day.matches.length;
  const leagues = LEAGUES.map(({ id }) => ({
    id,
    matches: day.matches.filter((m) => m.league === id).sort(byLiveThenKickoff),
  })).filter(({ matches }) => matches.length > 0);

  return (
    <section className="panel-surface overflow-hidden">
      <div className={PANEL_HEADER}>
        <h2 className="text-sm font-semibold text-white">{day.label}</h2>
        {day.date !== day.label && <span>{day.date}</span>}
        {count > 0 && (
          <span className="ml-auto">
            {count} {count === 1 ? "match" : "matches"} ·{" "}
            {getTimeZoneShortLabel(timeZone, new Date(day.matches[0].date))}
          </span>
        )}
      </div>
      {count === 0 && (
        <p className="p-4 text-center text-sm text-slate-400">
          No matches {day.label.toLowerCase()} in the leagues we cover.
        </p>
      )}
      {leagues.map(({ id, matches }) => (
        <div
          key={id}
          className="divide-y divide-white/5 not-last:border-b not-last:border-white/10"
        >
          <h3 className="bg-white/5 py-2 text-center text-xs font-semibold text-accent-200">
            <Link href={`/standings/${id}`} className="hover:text-white">
              {leagueName(id)}
            </Link>
          </h3>
          {matches.map((match) => (
            <FixtureRow
              key={match.id}
              match={match}
              timeZone={timeZone}
              isFlat
              onMatchClick={onMatchClick}
            />
          ))}
        </div>
      ))}
    </section>
  );
}
