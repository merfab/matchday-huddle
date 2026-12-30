"use client";

import { Scorer } from "@/lib/api";
import { cn } from "@/lib/cn";
import { getDisplayName } from "@/lib/teamNames";

interface LeaderboardProps {
  scorers: Scorer[];
  loading?: boolean;
  title?: string;
  fullHeight?: boolean;
  onPlayerClick: (id: number, name: string) => void;
}

const MEDAL_COLORS: Record<number, string> = {
  1: "text-yellow-400",
  2: "text-gray-300",
  3: "text-amber-600",
};

function StatRow({
  player,
  rank,
  primary,
  secondary,
  primaryLabel,
  secondaryLabel,
  primaryColor,
  onPlayerClick,
}: {
  player: Scorer;
  rank: number;
  primary: number | null;
  secondary: number | null;
  primaryLabel: string;
  secondaryLabel: string;
  primaryColor: string;
  onPlayerClick: (id: number, name: string) => void;
}) {
  const isTop3 = rank <= 3;
  return (
    <button
      type="button"
      onClick={() => onPlayerClick(player.player_id, player.player_name)}
      className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-white/5 focus-visible:bg-white/5 focus-visible:-outline-offset-2"
    >
      <span
        className={cn(
          "w-5 shrink-0 text-center text-xs font-bold",
          MEDAL_COLORS[rank] || "text-slate-400",
        )}
      >
        {rank}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-xs transition group-hover:text-violet-300",
            isTop3 ? "font-medium text-white" : "text-slate-300",
          )}
        >
          {player.player_name}
        </span>
        <span className="block truncate text-xs text-slate-400">
          {getDisplayName(player.team)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-3 text-xs">
        <span className="text-center">
          <span
            className={cn(
              "block font-bold",
              isTop3 ? primaryColor : "text-slate-300",
            )}
          >
            {primary}
          </span>
          <span className="block text-slate-400">{primaryLabel}</span>
        </span>
        {secondary !== null && (
          <span className="text-center">
            <span className="block text-slate-400">{secondary}</span>
            <span className="block text-slate-400">{secondaryLabel}</span>
          </span>
        )}
      </span>
    </button>
  );
}

function LoadingSkeleton({
  title,
  fullHeight,
}: {
  title: string;
  fullHeight?: boolean;
}) {
  return (
    <div className={cn("panel-surface p-4", fullHeight && "h-full")}>
      <h3 className="font-semibold mb-3 text-sm">{title}</h3>
      <div className="space-y-2">
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="h-10 bg-slate-700/50 rounded-sm animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

export function Leaderboard({
  scorers,
  loading,
  title = "Top Scorers",
  fullHeight,
  onPlayerClick,
}: LeaderboardProps) {
  if (loading) {
    return <LoadingSkeleton title={title} fullHeight={fullHeight} />;
  }

  return (
    <div
      className={cn("panel-surface p-4 flex flex-col", fullHeight && "h-full")}
    >
      <h3 className="font-semibold mb-3 text-sm shrink-0">{title}</h3>
      {scorers.length === 0 ? (
        <p className="text-slate-400 text-xs">No data available</p>
      ) : (
        <div
          className={cn(
            "space-y-1",
            fullHeight && "overflow-y-auto flex-1 min-h-0 scrollbar-thin pr-1",
          )}
        >
          {scorers.map((player, idx) => (
            <StatRow
              key={player.player_name}
              player={player}
              rank={idx + 1}
              primary={player.goals}
              secondary={player.assists}
              primaryLabel="Goals"
              secondaryLabel="Ast"
              primaryColor="text-emerald-400"
              onPlayerClick={onPlayerClick}
            />
          ))}
        </div>
      )}
    </div>
  );
}
