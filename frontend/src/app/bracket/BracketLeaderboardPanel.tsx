"use client";

import { BracketLeaderboardPayload } from "@/lib/api";

interface Props {
  leaderboardData: BracketLeaderboardPayload | null;
  leaderboardLoading: boolean;
  requiredPicks: number;
  tournamentSlug: string;
  onRefresh: () => void;
}

export function BracketLeaderboardPanel({
  leaderboardData,
  leaderboardLoading,
  requiredPicks,
  tournamentSlug: _tournamentSlug,
  onRefresh,
}: Props) {
  return (
    <section className="panel-surface p-4 md:p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Community Pulse</h2>
        <button
          onClick={onRefresh}
          disabled={leaderboardLoading}
          className="px-3 py-1.5 text-xs rounded-sm bg-slate-700 hover:bg-slate-600 disabled:opacity-50"
        >
          {leaderboardLoading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {leaderboardData ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
          <div className="rounded-lg bg-slate-800/60 border border-slate-700 p-3">
            <div className="text-slate-400 text-xs">Participants</div>
            <div className="text-xl font-bold">
              {leaderboardData.participants.total_entries}
            </div>
            <div className="text-slate-400 text-xs mt-1">
              {leaderboardData.participants.submitted_entries} submitted
            </div>
          </div>
          <div className="rounded-lg bg-slate-800/60 border border-slate-700 p-3">
            <div className="text-slate-400 text-xs">Results Recorded</div>
            <div className="text-xl font-bold">
              {leaderboardData.scoring.results_recorded}/{requiredPicks}
            </div>
            <div className="text-slate-400 text-xs mt-1">
              {leaderboardData.scoring.results_scorable} scorable now
            </div>
          </div>
          <div className="rounded-lg bg-slate-800/60 border border-slate-700 p-3">
            <div className="text-slate-400 text-xs">Points Available</div>
            <div className="text-xl font-bold">
              {leaderboardData.scoring.available_points}
            </div>
            <div className="text-slate-400 text-xs mt-1">
              Current scoring pool
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-400">
          Leaderboard analytics unavailable right now.
        </p>
      )}
    </section>
  );
}
