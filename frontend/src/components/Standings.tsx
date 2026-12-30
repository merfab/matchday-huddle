"use client";

import Image from "next/image";

import { FavouriteStar } from "@/components/FavouriteClub";
import { cn } from "@/lib/cn";
import { useFavouriteClub } from "@/lib/favouriteClub";
import { getDisplayName } from "@/lib/teamNames";
import { LEAGUE_ZONES, zoneAt } from "@/lib/zones";
import { League, Standing } from "@/types";

interface StandingsProps {
  standings: Standing[];
  loading?: boolean;
  league: League;
  fullHeight?: boolean;
  onClubClick: (id: number, name: string) => void;
}

// Shared column widths so the header row lines up with each data row.
const COL = {
  pos: "w-7",
  crest: "w-5",
  wdl: "w-16",
  gd: "w-8",
  pts: "w-7",
};

export function Standings({
  standings,
  loading,
  league,
  fullHeight,
  onClubClick,
}: StandingsProps) {
  const zones = LEAGUE_ZONES[league];
  const favourite = useFavouriteClub();

  if (loading) {
    return (
      <div
        className={cn(
          "panel-surface flex flex-col p-4",
          fullHeight && "h-full",
        )}
      >
        <h3 className="mb-3 text-sm font-semibold">Standings</h3>
        <div className="space-y-1.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded-sm bg-slate-700/50"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn("panel-surface flex flex-col p-4", fullHeight && "h-full")}
    >
      <h3 className="mb-3 text-sm font-semibold">Standings</h3>

      {/* Column header */}
      <div className="flex items-center gap-2 border-b border-white/5 px-2 pb-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">
        <span className={cn(COL.pos, "shrink-0")}>#</span>
        <span className={cn(COL.crest, "shrink-0")} />
        <span className="flex-1">Team</span>
        <span className={cn(COL.wdl, "shrink-0 text-center")}>W-D-L</span>
        <span className={cn(COL.gd, "shrink-0 text-center")}>GD</span>
        <span className={cn(COL.pts, "shrink-0 text-center")}>Pts</span>
      </div>

      <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1 scrollbar-thin">
        {standings.length === 0 && (
          <p className="px-2 py-3 text-xs text-slate-400">
            The table isn&apos;t available right now.
          </p>
        )}
        {standings.map((row) => {
          const zone = zoneAt(zones, row.position);
          const isFavourite = row.team_id === favourite?.id;
          return (
            <button
              key={row.team_id}
              type="button"
              onClick={() => onClubClick(row.team_id, row.team)}
              className={cn(
                "group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/5 focus-visible:bg-white/5 focus-visible:-outline-offset-2",
                isFavourite &&
                  "bg-accent-500/20 hover:bg-accent-500/30 focus-visible:bg-accent-500/30",
              )}
            >
              {/* Position + zone indicator */}
              <span
                className={cn(COL.pos, "flex shrink-0 items-center gap-1.5")}
              >
                <span
                  className={cn(
                    "h-4 w-1 rounded-full",
                    zone?.color ?? "bg-slate-600",
                  )}
                />
                <span className="text-xs font-medium tabular-nums text-slate-400">
                  {row.position}
                </span>
              </span>

              {/* Crest */}
              <span
                className={cn(
                  COL.crest,
                  "flex h-5 shrink-0 items-center justify-center",
                )}
              >
                {row.team_crest ? (
                  <Image
                    src={row.team_crest}
                    alt=""
                    width={18}
                    height={18}
                    className="object-contain"
                  />
                ) : (
                  <span className="h-4 w-4 rounded-full bg-slate-600" />
                )}
              </span>

              {/* Team name */}
              <span className="flex min-w-0 flex-1 gap-1 text-xs text-slate-200 transition group-hover:text-white">
                <span className="truncate">{getDisplayName(row.team)}</span>
                {isFavourite && <FavouriteStar className="self-center" />}
              </span>

              {/* Won-Drawn-Lost */}
              <span
                className={cn(
                  COL.wdl,
                  "shrink-0 text-center text-xs tabular-nums text-slate-400",
                )}
              >
                {row.won}-{row.drawn}-{row.lost}
              </span>

              {/* Goal difference */}
              <span
                className={cn(
                  COL.gd,
                  "shrink-0 text-center text-xs font-medium tabular-nums",
                  row.goal_difference > 0
                    ? "text-emerald-400"
                    : row.goal_difference < 0
                      ? "text-red-400"
                      : "text-slate-400",
                )}
              >
                {row.goal_difference > 0 ? "+" : ""}
                {row.goal_difference}
              </span>

              {/* Points */}
              <span
                className={cn(
                  COL.pts,
                  "shrink-0 text-center text-xs font-bold tabular-nums text-white",
                )}
              >
                {row.points}
              </span>
            </button>
          );
        })}
      </div>

      {/* Zone legend */}
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-white/5 pt-2 text-xs text-slate-400">
        {zones.map(({ color, label }) => (
          <div key={label} className="flex items-center gap-1">
            <div className={cn("h-1.5 w-1.5 rounded-full", color)} />
            {label}
          </div>
        ))}
      </div>
    </div>
  );
}
