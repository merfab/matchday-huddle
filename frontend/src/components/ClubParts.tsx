"use client";

import { useEffect, useState } from "react";

import { StaleNotice } from "@/components/StatusMessage";
import { useNow } from "@/lib/clock";
import {
  ClubMatch,
  Result,
  domesticLeague,
  matchResult,
  ordinal,
  recentForm,
  shortDate,
} from "@/lib/clubs";
import { cn } from "@/lib/cn";
import { getDisplayName } from "@/lib/teamNames";

export type { ClubMatch } from "@/lib/clubs";
export { domesticLeague } from "@/lib/clubs";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const POSITION_GROUPS = [
  { label: "Goalkeepers", match: /Goalkeeper/ },
  { label: "Defenders", match: /Defence|Back/ },
  { label: "Midfielders", match: /Midfield/ },
  { label: "Forwards", match: /Offence|Forward|Winger/ },
];

const RESULT_STYLES: Record<Result, string> = {
  W: "bg-emerald-500/20 text-emerald-300",
  D: "bg-slate-500/25 text-slate-300",
  L: "bg-red-500/20 text-red-300",
};

export function ResultChip({
  result,
  className,
}: {
  result: Result | null;
  className?: string;
}) {
  return result ? (
    <span
      className={cn(
        "grid h-7 w-7 shrink-0 place-items-center rounded-md text-xs font-bold",
        RESULT_STYLES[result],
        className,
      )}
    >
      {result}
    </span>
  ) : null;
}

export function MatchRow({
  match,
  teamId,
  isCompact = false,
  hasResult = true,
}: {
  match: ClubMatch;
  teamId: number;
  isCompact?: boolean;
  hasResult?: boolean;
}) {
  const isFinished = match.status === "FINISHED";
  const { home, away } = match.score?.fullTime ?? {};
  const pens = match.score?.penalties;
  const isHome = match.homeTeam.id === teamId;
  return (
    <div className="panel-surface flex items-center gap-3 p-3 text-sm">
      {isFinished && hasResult && (
        <ResultChip result={matchResult(match, teamId)} />
      )}
      <span
        className={cn(
          "shrink-0 whitespace-nowrap text-xs text-slate-500",
          hasResult ? "min-w-12" : "w-17",
        )}
      >
        {shortDate(match)}
      </span>
      <span className="grid min-w-0 flex-1 grid-cols-[1fr_auto_1fr] items-center gap-2">
        <span
          className={cn(
            "truncate text-right",
            isHome ? "font-semibold text-white" : "text-slate-400",
          )}
        >
          {getDisplayName(match.homeTeam.name)}
        </span>
        <span className="min-w-14 rounded-sm bg-white/6 px-2 py-1 text-center text-xs font-bold tabular-nums text-white">
          {isFinished
            ? `${home}–${away}${pens?.home != null ? ` (${pens.home}–${pens.away} p)` : ""}`
            : match.status === "SCHEDULED"
              ? "TBC"
              : new Date(match.date).toLocaleTimeString("en-US", {
                  hour: "numeric",
                  minute: "2-digit",
                })}
        </span>
        <span
          className={cn(
            "truncate",
            !isHome ? "font-semibold text-white" : "text-slate-400",
          )}
        >
          {getDisplayName(match.awayTeam.name)}
        </span>
      </span>
      {!isCompact && (
        <span className="hidden w-28 shrink-0 truncate text-right text-xs text-slate-500 sm:block">
          {match.competition.name.replace("UEFA ", "")}
        </span>
      )}
    </div>
  );
}

// League position (when the club is in a top-five league), last-5 form and next match.
export function ClubSnapshot({
  teamId,
  recent,
  upcoming,
  isStale,
  isCompact = false,
}: {
  teamId: number;
  recent: ClubMatch[];
  upcoming: ClubMatch[];
  isStale: boolean;
  isCompact?: boolean;
}) {
  const now = useNow();
  const league = domesticLeague([...recent, ...upcoming]);
  const [standing, setStanding] = useState<{
    position: number;
    points: number;
  } | null>(null);
  const [isTableStale, setIsTableStale] = useState(false);

  useEffect(() => {
    if (!league) {
      return;
    }
    fetch(`${API_BASE}/api/dashboard?league=${league}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        setStanding(
          d?.standings?.find(
            (s: { team_id: number }) => s.team_id === teamId,
          ) ?? null,
        );
        setIsTableStale(d?.stale ?? false);
      })
      .catch(() => setStanding(null));
  }, [league, teamId]);

  const form = recentForm(recent, teamId);
  const next = upcoming[0];
  const opponent =
    next &&
    getDisplayName(
      next.homeTeam.id === teamId ? next.awayTeam.name : next.homeTeam.name,
    );

  return (
    <div className="space-y-3">
      {(isStale || isTableStale) && <StaleNotice />}
      <dl
        className={cn(
          "grid grid-cols-2 gap-3",
          !isCompact && (league ? "sm:grid-cols-3" : "sm:grid-cols-2"),
        )}
      >
        {league && (
          <Stat label="League" isCompact={isCompact}>
            {standing ? (
              <>
                {ordinal(standing.position)}
                <span className="ml-1.5 text-sm font-normal text-slate-400">
                  {standing.points} pts
                </span>
              </>
            ) : (
              "–"
            )}
          </Stat>
        )}
        <Stat
          label="Form"
          isCompact={isCompact}
          className={cn(
            "order-last col-span-2",
            !isCompact && "sm:order-0 sm:col-span-1",
          )}
        >
          {form.length ? (
            <span className="flex gap-1">
              {form.map((r, i) => (
                <ResultChip key={i} result={r} />
              ))}
            </span>
          ) : (
            "–"
          )}
        </Stat>
        <Stat
          label="Next"
          isCompact={isCompact}
          className={cn(
            !league && "col-span-2",
            !league && !isCompact && "sm:col-span-1",
          )}
        >
          {next ? (
            <span className="block truncate">
              {next.homeTeam.id === teamId ? "vs " : "at "}
              {opponent}
              <span className="block text-sm font-normal text-slate-400">
                {now === null ? "\u00a0" : shortDate(next, new Date(now))}
              </span>
            </span>
          ) : (
            "–"
          )}
        </Stat>
      </dl>
    </div>
  );
}

function Stat({
  label,
  isCompact,
  className,
  children,
}: {
  label: string;
  isCompact: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border border-white/6 bg-white/3 px-3 py-2.5",
        className,
      )}
    >
      <dt className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </dt>
      <dd
        className={cn(
          "mt-1 font-bold text-white",
          isCompact ? "text-base" : "text-xl",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

export function clubMeta(team: {
  venue: string;
  founded: number;
  coach: string | null;
}): string {
  return [
    team.venue,
    team.founded && `Est. ${team.founded}`,
    team.coach && `Manager ${team.coach}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// `recent` is oldest-first (API order); results are shown newest-first.
export function MatchLists({
  teamId,
  recent,
  upcoming,
  isCompact = false,
}: {
  teamId: number;
  recent: ClubMatch[];
  upcoming: ClubMatch[];
  isCompact?: boolean;
}) {
  const Heading = isCompact ? "h3" : "h2";
  const sections = [
    { title: "Upcoming", list: upcoming },
    { title: "Recent results", list: [...recent].reverse() },
  ].filter((s) => s.list.length);
  if (!sections.length) {
    return (
      <p className="py-8 text-center text-sm text-slate-400">
        No matches this season
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {sections.map(({ title, list }) => (
        <section key={title}>
          <Heading className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            {title}
          </Heading>
          <div className="space-y-2">
            {list.map((m) => (
              <MatchRow
                key={m.id}
                match={m}
                teamId={teamId}
                isCompact={isCompact}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
