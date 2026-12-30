"use client";

import { useEffect, useState } from "react";

import Image from "next/image";

import { MatchRow, ResultChip } from "@/components/ClubParts";
import {
  DrawerHeader,
  DrawerMessage,
  DrawerSkeleton,
} from "@/components/DrawerPanel";
import { TryAgain } from "@/components/StatusMessage";
import { MatchDetail, MatchSide, getMatchDetail } from "@/lib/api";
import { matchResult, ordinal, recentForm } from "@/lib/clubs";
import { cn } from "@/lib/cn";
import {
  LIVE_STATUSES,
  kickoffZone,
  roundLabel,
  statusLabel,
} from "@/lib/matches";
import { getDisplayName } from "@/lib/teamNames";

const POLL_MS = 20_000;

interface MatchDrawerProps {
  matchId: number;
  onClose: () => void;
  onClubClick: (id: number, name: string) => void;
}

export function MatchDrawer({
  matchId,
  onClose,
  onClubClick,
}: MatchDrawerProps) {
  const [match, setMatch] = useState<MatchDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Refetch on a timer while the match is live; a failed refresh retries with backoff.
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let isLive = false;
    let failures = 0;
    const load = async () => {
      try {
        const data = await getMatchDetail(matchId, { signal: ctrl.signal });
        setMatch(data);
        setHasError(false);
        failures = 0;
        isLive = LIVE_STATUSES.has(data.status);
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          return;
        }
        setHasError(true);
        failures += 1;
      } finally {
        setIsLoading(false);
      }
      if (isLive) {
        timer = setTimeout(load, POLL_MS * Math.min(2 ** failures, 8));
      }
    };
    load();
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [matchId, attempt]);

  const title =
    [match?.competition, match && roundLabel(match.stage, match.matchday)]
      .filter(Boolean)
      .join(" · ") || "Match";

  return (
    <div className="flex h-full flex-col">
      <DrawerHeader title={title} onClose={onClose} />
      {isLoading ? (
        <DrawerSkeleton />
      ) : hasError && !match ? (
        <DrawerMessage>
          Couldn&apos;t load this match.
          <TryAgain
            onClick={() => {
              setIsLoading(true);
              setAttempt((n) => n + 1);
            }}
          />
        </DrawerMessage>
      ) : match ? (
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-6 scrollbar-thin">
          {hasError && (
            <p className="text-center text-xs text-amber-300">
              Reconnecting… the score may be out of date.
            </p>
          )}
          <Scoreboard match={match} onClubClick={onClubClick} />
          <FormAndTable match={match} />
          <HeadToHead match={match} />
          <MatchInfo match={match} />
        </div>
      ) : null}
    </div>
  );
}

function Scoreboard({
  match,
  onClubClick,
}: {
  match: MatchDetail;
  onClubClick: (id: number, name: string) => void;
}) {
  const { full_time, half_time, penalties, duration } = match.score;
  const label = statusLabel(match.status, duration, match.minute);
  const isLive = LIVE_STATUSES.has(match.status);
  const hasScore = full_time.home != null && full_time.away != null;
  const kickoff = new Date(match.utc_date);

  return (
    <section className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
      <h2 className="sr-only">
        {getDisplayName(match.home_team.name)} vs{" "}
        {getDisplayName(match.away_team.name)}
      </h2>
      <TeamButton team={match.home_team} onClick={onClubClick} />
      <div className="flex flex-col items-center gap-1.5">
        {label ? (
          <span
            className={cn(
              "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide",
              isLive
                ? "bg-red-500/15 text-red-300"
                : "bg-white/6 text-slate-400",
            )}
          >
            {isLive && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
            )}
            {label}
          </span>
        ) : (
          <span className="text-xs text-slate-400">
            {kickoff.toLocaleDateString("en-US", {
              weekday: "short",
              month: "short",
              day: "numeric",
              timeZone: kickoffZone(match.status, undefined),
            })}
          </span>
        )}
        <span className="text-4xl font-black tabular-nums text-white">
          {hasScore
            ? `${full_time.home}–${full_time.away}`
            : match.status === "TIMED"
              ? kickoff.toLocaleTimeString("en-US", {
                  hour: "numeric",
                  minute: "2-digit",
                })
              : match.status === "SCHEDULED"
                ? "TBC"
                : "–"}
        </span>
        {hasScore && (
          <span className="text-[11px] text-slate-500">
            {[
              half_time.home != null &&
                `HT ${half_time.home}–${half_time.away}`,
              penalties?.home != null &&
                `Pens ${penalties.home}–${penalties.away}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </div>
      <TeamButton team={match.away_team} onClick={onClubClick} />
    </section>
  );
}

function TeamButton({
  team,
  onClick,
}: {
  team: MatchSide;
  onClick: (id: number, name: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onClick(team.id, team.name)}
      className="group flex min-w-0 flex-col items-center gap-2"
    >
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white/6 p-2 transition group-hover:bg-white/10">
        {team.crest && (
          <Image
            src={team.crest}
            alt=""
            width={44}
            height={44}
            className="object-contain"
          />
        )}
      </span>
      <span className="line-clamp-2 text-center text-sm font-semibold text-white group-hover:text-accent-200">
        {getDisplayName(team.name)}
      </span>
    </button>
  );
}

function FormAndTable({ match }: { match: MatchDetail }) {
  const sides = [match.home_team, match.away_team];
  if (sides.every((t) => !t.recent.length && t.position == null)) {
    return null;
  }
  return (
    <section>
      <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
        Form before kickoff · table now
      </h3>
      <div className="grid grid-cols-2 gap-3">
        {sides.map((team, i) => (
          <div
            key={team.id}
            className={cn(
              "rounded-xl border border-white/6 bg-white/3 p-3",
              i === 1 && "text-right",
            )}
          >
            <p className="text-sm font-bold text-white">
              {team.position ? ordinal(team.position) : "–"}
              {team.points != null && (
                <span className="ml-1.5 text-xs font-normal text-slate-400">
                  {team.points} pts
                </span>
              )}
            </p>
            <div className={cn("mt-2 flex gap-1", i === 1 && "justify-end")}>
              {recentForm(team.recent, team.id).map((r, j) => (
                <ResultChip
                  key={j}
                  result={r}
                  className="h-6 w-6 text-[11px]"
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HeadToHead({ match }: { match: MatchDetail }) {
  const meetings = match.head_to_head;
  if (!meetings.length) {
    return null;
  }
  const { home_team: home, away_team: away } = match;
  const results = meetings.map((m) => matchResult(m, home.id));
  const record = [
    {
      label: getDisplayName(home.name),
      value: results.filter((r) => r === "W").length,
    },
    { label: "Draws", value: results.filter((r) => r === "D").length },
    {
      label: getDisplayName(away.name),
      value: results.filter((r) => r === "L").length,
    },
  ];
  return (
    <section>
      <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
        Last {meetings.length} meetings
      </h3>
      <dl className="mb-3 grid grid-cols-3 gap-3 text-center">
        {record.map((r) => (
          <div
            key={r.label}
            className="rounded-xl border border-white/6 bg-white/3 p-2"
          >
            <dd className="text-xl font-bold tabular-nums text-white">
              {r.value}
            </dd>
            <dt className="truncate text-[10px] uppercase tracking-wider text-slate-500">
              {r.label}
            </dt>
          </div>
        ))}
      </dl>
      <div className="space-y-2">
        {meetings.map((m) => (
          <MatchRow
            key={m.id}
            match={m}
            teamId={home.id}
            isCompact
            hasResult={false}
          />
        ))}
      </div>
    </section>
  );
}

function MatchInfo({ match }: { match: MatchDetail }) {
  const rows = [
    {
      label: "Kickoff",
      value: new Date(match.utc_date).toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: kickoffZone(match.status, undefined),
        ...(match.status !== "SCHEDULED" && {
          hour: "numeric",
          minute: "2-digit",
        }),
      }),
    },
    { label: "Referee", value: match.referee },
  ].filter((r) => r.value);
  return (
    <section>
      <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
        Match info
      </h3>
      <dl className="divide-y divide-white/6 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between py-2">
            <dt className="text-slate-500">{r.label}</dt>
            <dd className="text-slate-200">{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
