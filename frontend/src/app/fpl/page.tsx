"use client";

import { useCallback, useEffect, useState } from "react";

import Image from "next/image";

import { cn } from "@/lib/cn";
import { parseManagerId } from "@/lib/fpl";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const STORAGE_KEY = "fpl_manager_id";

interface Manager {
  id: number;
  first_name: string;
  last_name: string;
  team_name: string;
  overall_rank: number;
  overall_points: number;
  gw_points: number;
  gw_rank: number;
  current_gw: number;
  gw_average: number | null;
  gw_highest: number | null;
  gw_history: GWHistory[];
}

interface GWHistory {
  event: number;
  points: number;
  total_points: number;
  rank: number;
  overall_rank: number | null;
  transfers: number;
  transfers_cost: number;
  points_on_bench: number;
}

interface Pick {
  position: number;
  is_captain: boolean;
  is_vice_captain: boolean;
  multiplier: number;
  player_id: number;
  player_name: string;
  team_short: string;
  team_code: number | null;
  news: string | null;
  position_type: string;
  position_type_id: number;
  gw_points: number;
  total_points: number;
  selected_by: string;
  status: string;
}

interface Squad {
  picks: Pick[];
  active_chip: string | null;
  gw: number;
}

export default function FPLPage() {
  const [inputId, setInputId] = useState("");
  const [manager, setManager] = useState<Manager | null>(null);
  const [squad, setSquad] = useState<Squad | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async (id: string) => {
    setIsLoading(true);
    setError(null);
    setManager(null);
    setSquad(null);
    try {
      const [managerRes, squadRes] = await Promise.all([
        fetch(`${API_BASE}/api/fpl/manager/${id}`),
        fetch(`${API_BASE}/api/fpl/manager/${id}/squad`),
      ]);
      if (!managerRes.ok) {
        const body = await managerRes.json().catch(() => ({}));
        throw new Error(body?.detail ?? "Manager not found. Check your ID.");
      }
      if (!squadRes.ok) {
        const body = await squadRes.json().catch(() => ({}));
        throw new Error(body?.detail ?? "Could not load squad.");
      }
      const [managerData, squadData] = await Promise.all([
        managerRes.json(),
        squadRes.json(),
      ]);
      setManager(managerData);
      setSquad(squadData);
      localStorage.setItem(STORAGE_KEY, id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Restore saved manager ID on mount
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      // localStorage is browser-only; reading it during render would break hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInputId(saved);
      fetchData(saved);
    }
  }, [fetchData]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const id = parseManagerId(inputId);
    if (!id) {
      setError(
        "Couldn't find an ID. Paste your FPL Points page link or enter the number.",
      );
      return;
    }
    setInputId(id);
    fetchData(id);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4">
      {/* Header */}
      <div className="panel-surface p-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold text-white">
              Fantasy Premier League
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Your squad, points and rank for the current gameweek.
            </p>
          </div>
          <form onSubmit={handleSubmit} className="flex gap-2 sm:shrink-0">
            <input
              type="text"
              aria-label="FPL manager ID or team link"
              placeholder="ID or team link"
              value={inputId}
              onChange={(e) => setInputId(e.target.value)}
              className="w-full sm:w-44 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-hidden focus:border-violet-500/50 transition"
            />
            <button
              type="submit"
              disabled={isLoading || !inputId.trim()}
              className="px-4 py-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg transition"
            >
              {isLoading ? "Loading…" : "Load"}
            </button>
          </form>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="panel-surface p-4 border border-red-500/20 text-red-400 text-sm"
        >
          {error}
        </div>
      )}

      {isLoading && <LoadingSkeleton />}

      {!isLoading && manager && squad && (
        <>
          <ManagerHero manager={manager} activeChip={squad.active_chip} />
          <Pitch squad={squad} points={manager.gw_points} />
          <PointsChart
            history={manager.gw_history}
            currentGw={manager.current_gw}
          />
          <p className="text-center text-slate-600 text-[11px] pb-4">
            Points update with a delay during live gameweeks. Data from the
            official FPL API.
          </p>
        </>
      )}

      {!isLoading && !manager && <EmptyState />}
    </div>
  );
}

function ManagerHero({
  manager,
  activeChip,
}: {
  manager: Manager;
  activeChip: string | null;
}) {
  const [previous, latest] =
    manager.gw_history.length >= 2 ? manager.gw_history.slice(-2) : [];
  const rankChange =
    previous?.overall_rank && latest?.overall_rank
      ? previous.overall_rank - latest.overall_rank
      : null;
  const vsAverage = manager.gw_average
    ? manager.gw_points - manager.gw_average
    : null;

  return (
    <section className="panel-surface overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 bg-linear-to-br from-accent-500/20 via-transparent to-emerald-500/10 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
            Gameweek {manager.current_gw}
          </p>
          <h2 className="mt-1 truncate text-2xl font-bold text-white">
            {manager.team_name}
          </h2>
          <p className="text-sm text-slate-400">
            {manager.first_name} {manager.last_name}
          </p>
        </div>
        {activeChip && (
          <span className="rounded-full bg-accent-500/25 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-accent-200 ring-1 ring-accent-400/40">
            {formatChip(activeChip)} active
          </span>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-px bg-white/6 sm:grid-cols-4">
        <HeroStat label="GW points" value={manager.gw_points} isHighlight>
          {vsAverage != null && (
            <span
              className={cn(
                vsAverage >= 0 ? "text-emerald-300" : "text-red-300",
              )}
            >
              {vsAverage >= 0 ? "+" : ""}
              {vsAverage} vs avg {manager.gw_average}
            </span>
          )}
        </HeroStat>
        <HeroStat label="GW rank" value={formatRank(manager.gw_rank)}>
          {manager.gw_highest != null && `Top score ${manager.gw_highest}`}
        </HeroStat>
        <HeroStat label="Total points" value={manager.overall_points} />
        <HeroStat label="Overall rank" value={formatRank(manager.overall_rank)}>
          {rankChange != null && rankChange !== 0 && (
            <span
              className={cn(
                rankChange > 0 ? "text-emerald-300" : "text-red-300",
              )}
            >
              {rankChange > 0 ? "▲" : "▼"} {formatRank(Math.abs(rankChange))}
            </span>
          )}
        </HeroStat>
      </dl>
    </section>
  );
}

function HeroStat({
  label,
  value,
  isHighlight = false,
  children,
}: {
  label: string;
  value: number | string;
  isHighlight?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-slate-900/90 px-4 py-3">
      <dt className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </dt>
      <dd
        className={cn(
          "text-2xl font-bold tabular-nums",
          isHighlight ? "text-accent-200" : "text-white",
        )}
      >
        {value}
      </dd>
      <dd className="h-4 text-[11px] text-slate-500">{children}</dd>
    </div>
  );
}

const ROWS = [1, 2, 3, 4]; // GK, DEF, MID, FWD, top to bottom as in FPL

function pickPoints(pick: Pick): number {
  return pick.gw_points * Math.max(pick.multiplier, 1);
}

function Pitch({ squad, points }: { squad: Squad; points: number }) {
  const starters = squad.picks.filter((p) => p.position <= 11);
  const bench = squad.picks
    .filter((p) => p.position >= 12)
    .sort((a, b) => a.position - b.position);

  return (
    <section className="panel-surface overflow-hidden">
      <div className="flex items-baseline justify-between px-5 py-3">
        <h2 className="text-sm font-semibold text-white">
          Gameweek {squad.gw} team
        </h2>
        <p className="text-xs text-slate-400">
          <span className="font-bold text-white">{points}</span> pts
        </p>
      </div>
      <div className="relative space-y-4 bg-[repeating-linear-gradient(180deg,#14532d_0,#14532d_44px,#166534_44px,#166534_88px)] px-2 py-5 sm:space-y-6 sm:py-7">
        <div className="pointer-events-none absolute inset-x-[22%] top-0 h-14 border-x-2 border-b-2 border-white/25" />
        <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t-2 border-white/20" />
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/20" />
        {ROWS.map((row) => (
          <div
            key={row}
            className="relative flex justify-center gap-1 sm:gap-6"
          >
            {starters
              .filter((p) => p.position_type_id === row)
              .map((p) => (
                <PlayerToken key={p.player_id} pick={p} />
              ))}
          </div>
        ))}
      </div>
      {bench.length > 0 && (
        <div className="bg-slate-950/60 px-2 py-4">
          <h3 className="mb-2 text-center text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Bench
          </h3>
          <div className="flex justify-center gap-1 sm:gap-6">
            {bench.map((p) => (
              <PlayerToken key={p.player_id} pick={p} isBench />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

const STATUS_DOT: Record<string, string> = {
  d: "bg-amber-400",
  i: "bg-red-500",
  s: "bg-red-500",
  u: "bg-slate-400",
};

function PlayerToken({
  pick,
  isBench = false,
}: {
  pick: Pick;
  isBench?: boolean;
}) {
  const badge = pick.is_captain
    ? pick.multiplier === 3
      ? "TC"
      : "C"
    : pick.is_vice_captain
      ? "V"
      : null;
  const [hasKitFailed, setHasKitFailed] = useState(false);
  const kit =
    !hasKitFailed &&
    pick.team_code &&
    `https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_${pick.team_code}${pick.position_type_id === 1 ? "_1" : ""}-110.webp`;

  return (
    <div
      title={pick.news ?? undefined}
      className={cn(
        "flex w-17 flex-col items-center sm:w-24",
        isBench && "opacity-80",
      )}
    >
      <div className="relative h-11 w-11 sm:h-14 sm:w-14">
        {kit && (
          <Image
            src={kit}
            alt=""
            width={56}
            height={56}
            className="h-full w-full object-contain drop-shadow-md"
            unoptimized
            onError={() => setHasKitFailed(true)}
          />
        )}
        {!kit && (
          <span className="grid h-full w-full place-items-center rounded-full bg-slate-950/70 text-[10px] font-bold text-white">
            {pick.team_short}
          </span>
        )}
        {badge && (
          <span
            className={cn(
              "absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[9px] font-black",
              badge === "V"
                ? "bg-slate-200 text-slate-900"
                : "bg-amber-400 text-slate-950",
            )}
          >
            {badge}
          </span>
        )}
        {STATUS_DOT[pick.status] && (
          <span
            aria-label={pick.news ?? "Availability doubt"}
            className={cn(
              "absolute -left-1 -top-1 h-3 w-3 rounded-full ring-2 ring-green-950",
              STATUS_DOT[pick.status],
            )}
          />
        )}
      </div>
      <span className="mt-1 w-full truncate rounded-t bg-slate-950/85 px-1 py-0.5 text-center text-[10px] font-semibold text-white sm:text-[11px]">
        {pick.player_name}
      </span>
      <span className="w-full rounded-b bg-accent-500/90 py-0.5 text-center text-[10px] font-bold tabular-nums text-white sm:text-[11px]">
        {pickPoints(pick)}
      </span>
    </div>
  );
}

function PointsChart({
  history,
  currentGw,
}: {
  history: GWHistory[];
  currentGw: number;
}) {
  const recent = history.slice(-10);
  if (!recent.length) {
    return null;
  }
  const max = Math.max(...recent.map((g) => g.points), 1);
  const avg = Math.round(
    recent.reduce((s, g) => s + g.points, 0) / recent.length,
  );

  return (
    <section className="panel-surface p-5">
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-white">Points by gameweek</h2>
        <p className="text-xs text-slate-400">
          Your average <span className="font-semibold text-white">{avg}</span>
        </p>
      </div>
      <div className="flex h-28 items-end gap-1.5">
        {recent.map((gw) => (
          <div
            key={gw.event}
            title={`GW${gw.event}: ${gw.points} pts${gw.transfers_cost ? `, -${gw.transfers_cost} hit` : ""}, ${gw.points_on_bench} on bench`}
            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
          >
            <span className="text-[10px] font-semibold tabular-nums text-slate-300">
              {gw.points}
            </span>
            <div
              className={cn(
                "w-full rounded-t",
                gw.event === currentGw ? "bg-accent-500" : "bg-slate-600",
              )}
              style={{ height: `${Math.max(6, (gw.points / max) * 72)}%` }}
            />
            <span className="text-[10px] text-slate-500">GW{gw.event}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function formatRank(rank: number): string {
  if (!rank) {
    return "—";
  }
  if (rank >= 1_000_000) {
    return `${(rank / 1_000_000).toFixed(1)}M`;
  }
  if (rank >= 1_000) {
    return `${(rank / 1_000).toFixed(0)}K`;
  }
  return rank.toLocaleString();
}

function formatChip(chip: string): string {
  const labels: Record<string, string> = {
    bboost: "Bench Boost",
    freehit: "Free Hit",
    wildcard: "Wildcard",
    "3xc": "Triple Captain",
  };
  return labels[chip] ?? chip;
}

function EmptyState() {
  return (
    <div className="panel-surface p-8 text-sm text-slate-400">
      <h2 className="mb-4 font-semibold text-white">Find your manager ID</h2>
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          In a browser (not the app), log in at{" "}
          <a
            href="https://fantasy.premierleague.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-300 underline underline-offset-2 hover:text-accent-200"
          >
            fantasy.premierleague.com
          </a>{" "}
          (Fantasy Premier League, not Draft).
        </li>
        <li>
          Open <span className="text-slate-200">Pick Team</span>, scroll down
          and click <span className="text-slate-200">Gameweek History</span>.
        </li>
        <li>
          Copy the address bar and paste it above. The ID is the number after{" "}
          <code className="rounded-sm bg-white/5 px-1 text-slate-300">
            /entry/
          </code>
          , so you can also type just that.
        </li>
      </ol>
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="animate-pulse space-y-4">
      <div className="panel-surface h-44" />
      <div className="panel-surface h-104 bg-green-900/20" />
    </div>
  );
}
