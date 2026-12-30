"use client";

import { useState } from "react";

import Image from "next/image";

import { BracketConfig } from "@/lib/api";
import { cn } from "@/lib/cn";

type Picks = Record<string, string>;
type TeamMeta = Record<string, { tla: string; crest: string }>;

// Resolved teams render as their FIFA 3-letter code (e.g. "RSA"); unresolved
// seed placeholders ("3rd-5", "1D") have no metadata and show as-is.
function teamLabel(team: string | null, meta: TeamMeta): string | null {
  if (!team) {
    return team;
  }
  return meta[team]?.tla ?? team;
}

interface Props {
  config: BracketConfig;
  picks: Picks;
  officialResults: Record<string, string>;
  canEdit: boolean;
  onPick: (matchId: string, team: string) => void;
}

export function BracketBoard({
  config,
  picks,
  officialResults,
  canEdit,
  onPick,
}: Props) {
  const [mobileRound, setMobileRound] = useState("r32");

  const getTeamsForMatch = (
    matchId: string,
  ): [string | null, string | null] => {
    if (config.matches[matchId]) {
      return [config.matches[matchId].home, config.matches[matchId].away];
    }
    const flow = config.flow[matchId];
    if (!flow) {
      return [null, null];
    }
    const teamA = officialResults[flow[0]] || picks[flow[0]] || null;
    const teamB = officialResults[flow[1]] || picks[flow[1]] || null;
    return [teamA, teamB];
  };

  const RIGHT_SIDE = new Set([
    "r32_9",
    "r32_10",
    "r32_11",
    "r32_12",
    "r32_13",
    "r32_14",
    "r32_15",
    "r32_16",
    "r16_5",
    "r16_6",
    "r16_7",
    "r16_8",
    "qf_3",
    "qf_4",
    "sf_2",
  ]);

  const mc = (id: string, fullWidth = false) => (
    <MatchCard
      key={id}
      id={id}
      picks={picks}
      onPick={onPick}
      getTeams={getTeamsForMatch}
      canEdit={canEdit}
      teamMeta={config.team_meta}
      officialWinner={officialResults[id] ?? null}
      rightSide={RIGHT_SIDE.has(id)}
      fullWidth={fullWidth}
    />
  );

  const hasR32 = Array.from({ length: 16 }, (_, i) => `r32_${i + 1}`).every(
    (id) => id in officialResults,
  );
  const hasR16 = [
    "r16_1",
    "r16_2",
    "r16_3",
    "r16_4",
    "r16_5",
    "r16_6",
    "r16_7",
    "r16_8",
  ].every((id) => id in officialResults);
  const hasQF = ["qf_1", "qf_2", "qf_3", "qf_4"].every(
    (id) => id in officialResults,
  );
  const hasSF = ["sf_1", "sf_2"].every((id) => id in officialResults);

  // One round at a time on phones — the two-sided tree can't fit a narrow
  // screen, so mobile picks a round from the selector below and shows its
  // matches as full-width cards (see the md:hidden block).
  const finalTeam = officialResults.final || picks.final || null;
  const mobileRounds = [
    {
      key: "r32",
      label: "R32",
      title: "Round of 32",
      ids: Array.from({ length: 16 }, (_, i) => `r32_${i + 1}`),
      hint: undefined as string | undefined,
    },
    {
      key: "r16",
      label: "R16",
      title: "Round of 16",
      ids: Array.from({ length: 8 }, (_, i) => `r16_${i + 1}`),
      hint: hasR32 ? "Teams confirmed" : "Awaiting R32 results",
    },
    {
      key: "qf",
      label: "QF",
      title: "Quarterfinal",
      ids: ["qf_1", "qf_2", "qf_3", "qf_4"],
      hint: hasR16 ? "Teams confirmed" : "Awaiting R16 results",
    },
    {
      key: "sf",
      label: "SF",
      title: "Semifinal",
      ids: ["sf_1", "sf_2"],
      hint: hasQF ? "Teams confirmed" : "Awaiting QF results",
    },
    {
      key: "final",
      label: "Final",
      title: "Final",
      ids: ["final"],
      hint: hasSF ? "Teams confirmed" : "Awaiting SF results",
    },
  ];
  const activeRound =
    mobileRounds.find((r) => r.key === mobileRound) ?? mobileRounds[0];
  const isFinalRound = activeRound.key === "final";

  return (
    <div className="bg-slate-900/45 border border-slate-700/70 rounded-2xl p-3">
      {/* Desktop: two-sided tree. Equal-height columns + justify-around make
          every round's card sit at the vertical midpoint of its two feeders
          (n items land at (2i-1)/2n of the height), so the bracket is symmetric
          without manual spacers. */}
      <div className="hidden md:flex items-stretch justify-center gap-1 sm:gap-1.5 h-176 overflow-x-auto">
        <RoundColumn title="Round of 32">
          {mc("r32_1")}
          {mc("r32_2")}
          {mc("r32_3")}
          {mc("r32_4")}
          {mc("r32_5")}
          {mc("r32_6")}
          {mc("r32_7")}
          {mc("r32_8")}
        </RoundColumn>
        <Connector feeders={8} side="left" />

        <RoundColumn
          title="Round of 16"
          hint={hasR32 ? "Teams confirmed" : "Awaiting R32 results"}
        >
          {mc("r16_1")}
          {mc("r16_2")}
          {mc("r16_3")}
          {mc("r16_4")}
        </RoundColumn>
        <Connector feeders={4} side="left" />

        <RoundColumn
          title="Quarter"
          hint={hasR16 ? "Teams confirmed" : "Awaiting R16 results"}
        >
          {mc("qf_1")}
          {mc("qf_2")}
        </RoundColumn>
        <Connector feeders={2} side="left" />

        <RoundColumn
          title="Semi"
          hint={hasQF ? "Teams confirmed" : "Awaiting QF results"}
        >
          {mc("sf_1")}
        </RoundColumn>
        <Connector feeders={1} side="left" />

        <div className="flex flex-col h-full">
          <ColumnHeader
            title="Final"
            hint={hasSF ? "Teams confirmed" : "Awaiting SF results"}
            accent
          />
          <div className="flex-1 flex items-center">
            <div className="bg-linear-to-b from-yellow-600/20 to-transparent border border-yellow-600/30 rounded-lg p-2">
              {mc("final")}
              {finalTeam && (
                <ChampionBanner team={finalTeam} teamMeta={config.team_meta} />
              )}
            </div>
          </div>
        </div>
        <Connector feeders={1} side="right" />

        <RoundColumn
          title="Semi"
          hint={hasQF ? "Teams confirmed" : "Awaiting QF results"}
        >
          {mc("sf_2")}
        </RoundColumn>
        <Connector feeders={2} side="right" />

        <RoundColumn
          title="Quarter"
          hint={hasR16 ? "Teams confirmed" : "Awaiting R16 results"}
        >
          {mc("qf_3")}
          {mc("qf_4")}
        </RoundColumn>
        <Connector feeders={4} side="right" />

        <RoundColumn
          title="Round of 16"
          hint={hasR32 ? "Teams confirmed" : "Awaiting R32 results"}
        >
          {mc("r16_5")}
          {mc("r16_6")}
          {mc("r16_7")}
          {mc("r16_8")}
        </RoundColumn>
        <Connector feeders={8} side="right" />

        <RoundColumn title="Round of 32">
          {mc("r32_9")}
          {mc("r32_10")}
          {mc("r32_11")}
          {mc("r32_12")}
          {mc("r32_13")}
          {mc("r32_14")}
          {mc("r32_15")}
          {mc("r32_16")}
        </RoundColumn>
      </div>

      {/* Mobile: one round at a time, selected from the pill bar. */}
      <div className="md:hidden">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {mobileRounds.map((r) => {
            const isActive = r.key === activeRound.key;
            return (
              <button
                key={r.key}
                onClick={() => setMobileRound(r.key)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors",
                  isActive && r.key === "final"
                    ? "bg-yellow-600/30 text-yellow-300 border border-yellow-600/40"
                    : isActive
                      ? "bg-slate-700 text-white"
                      : "bg-slate-800/60 text-slate-400 hover:text-slate-200",
                )}
              >
                {r.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 text-center">
          <div
            className={cn(
              "text-[11px] font-semibold uppercase tracking-[0.14em]",
              isFinalRound ? "text-yellow-500" : "text-slate-400",
            )}
          >
            {activeRound.title}
          </div>
          {activeRound.hint && (
            <p className="text-[11px] text-slate-500 mt-0.5">
              {activeRound.hint}
            </p>
          )}
        </div>

        {isFinalRound ? (
          <div className="mt-3 bg-linear-to-b from-yellow-600/20 to-transparent border border-yellow-600/30 rounded-lg p-3">
            {mc("final", true)}
            {finalTeam && (
              <ChampionBanner team={finalTeam} teamMeta={config.team_meta} />
            )}
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-2">
            {activeRound.ids.map((id) => mc(id, true))}
          </div>
        )}
      </div>
    </div>
  );
}

function ChampionBanner({
  team,
  teamMeta,
}: {
  team: string;
  teamMeta: TeamMeta;
}) {
  return (
    <div className="text-center mt-3 pt-3 border-t border-yellow-600/30">
      <div className="text-[10px] text-yellow-500 uppercase tracking-wider mb-1">
        Champion
      </div>
      <div className="flex items-center justify-center gap-2">
        <TeamLogo team={team} size={24} teamMeta={teamMeta} />
        <span className="text-sm font-bold text-yellow-400">
          {teamLabel(team, teamMeta)}
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Internal bracket UI primitives
// ---------------------------------------------------------------------------

// Fixed-height header so every column's match area starts at the same Y, which
// is what keeps the justify-around centers aligned across rounds.
const HEADER_HEIGHT = "h-12";

function ColumnHeader({
  title,
  hint,
  accent = false,
}: {
  title: string;
  hint?: string;
  accent?: boolean;
}) {
  return (
    <div className={cn(HEADER_HEIGHT, "shrink-0 text-center")}>
      <div
        className={cn(
          "text-[10px] font-semibold uppercase tracking-[0.14em]",
          accent ? "text-yellow-500" : "text-slate-400",
        )}
      >
        {title}
      </div>
      {hint && <p className="text-[10px] text-slate-500 mt-0.5">{hint}</p>}
    </div>
  );
}

function RoundColumn({
  title,
  children,
  hint,
}: {
  title: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="flex flex-col h-full">
      <ColumnHeader title={title} hint={hint} />
      <div className="flex-1 flex flex-col justify-around">{children}</div>
    </div>
  );
}

// Draws the bracket lines feeding the next round. `feeders` is the number of
// cards on this side entering the gap; they merge into feeders/2 ties. With
// justify-around over the same height as the columns, each arm spans exactly its
// feeder pair and its centre lines up with the next round's card. feeders === 1
// is the semi-final → final link (a single straight line, no merge).
function Connector({
  feeders,
  side,
}: {
  feeders: number;
  side: "left" | "right";
}) {
  const isMerge = feeders > 1;
  // A single straight line links the semi-final winner to the final.
  if (!isMerge) {
    return (
      <div className="hidden md:flex flex-col h-full w-3 lg:w-4">
        <div className={cn(HEADER_HEIGHT, "shrink-0")} />
        <div className="flex-1 flex items-center">
          <div className="w-full border-t border-slate-600/70" />
        </div>
      </div>
    );
  }
  return (
    <div className="hidden md:flex flex-col h-full w-3 lg:w-4">
      <div className={cn(HEADER_HEIGHT, "shrink-0")} />
      <div className="flex-1 flex flex-col justify-around">
        {Array.from({ length: feeders / 2 }).map((_, i) => (
          <div
            key={i}
            style={{ height: `${100 / feeders}%` }}
            className={cn(
              "relative border-y border-slate-600/70",
              side === "left"
                ? "border-r rounded-r-md"
                : "border-l rounded-l-md",
            )}
          >
            {/* Stub bridging the gap to the next round's card. */}
            <div
              className={cn(
                "absolute top-1/2 -translate-y-1/2 w-2 border-t border-slate-600/70",
                side === "left" ? "left-full" : "right-full",
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function TeamLogo({
  team,
  size = 16,
  teamMeta,
}: {
  team: string | null;
  size?: number;
  teamMeta: TeamMeta;
}) {
  const crest = team ? teamMeta[team]?.crest : null;
  // No crest means a placeholder seed (e.g. "1A", "3rd-1") rather than a
  // resolved team — show the "?" bubble instead of a broken image.
  if (!team || !crest) {
    return (
      <div
        className="rounded-full bg-gray-600 text-[9px] font-bold text-white flex items-center justify-center"
        style={{ width: size, height: size }}
      >
        ?
      </div>
    );
  }
  return (
    <div
      className="rounded-full bg-white p-0.5 flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <Image
        src={crest}
        alt={team}
        width={size}
        height={size}
        className="object-contain"
        unoptimized
      />
    </div>
  );
}

interface MatchCardProps {
  id: string;
  picks: Picks;
  canEdit: boolean;
  onPick: (matchId: string, team: string) => void;
  getTeams: (matchId: string) => [string | null, string | null];
  teamMeta: TeamMeta;
  officialWinner?: string | null;
  rightSide?: boolean;
  fullWidth?: boolean;
}

function MatchCard({
  id,
  picks,
  onPick,
  getTeams,
  canEdit,
  teamMeta,
  officialWinner,
  rightSide = false,
  fullWidth = false,
}: MatchCardProps) {
  const [teamA, teamB] = getTeams(id);
  const selected = picks[id];
  const ready = Boolean(teamA && teamB);

  return (
    <div
      className={cn(
        "bg-slate-800/95 border border-slate-600/70 rounded-lg overflow-hidden shadow-[0_4px_12px_rgba(2,6,23,0.42)]",
        fullWidth ? "w-full" : "w-20 md:w-23 lg:w-26",
      )}
    >
      <TeamRow
        team={teamA}
        matchId={id}
        slot="home"
        isSelected={selected === teamA}
        isOfficialWinner={officialWinner === teamA && teamA !== null}
        canPick={ready && canEdit}
        onPick={() => teamA && onPick(id, teamA)}
        teamMeta={teamMeta}
        rightSide={rightSide}
        fullWidth={fullWidth}
      />
      <div className="h-[2px] bg-slate-600/70" />
      <TeamRow
        team={teamB}
        matchId={id}
        slot="away"
        isSelected={selected === teamB}
        isOfficialWinner={officialWinner === teamB && teamB !== null}
        canPick={ready && canEdit}
        onPick={() => teamB && onPick(id, teamB)}
        teamMeta={teamMeta}
        rightSide={rightSide}
        fullWidth={fullWidth}
      />
    </div>
  );
}

interface TeamRowProps {
  team: string | null;
  matchId: string;
  slot: "home" | "away";
  isSelected: boolean;
  isOfficialWinner: boolean;
  canPick: boolean;
  onPick: () => void;
  teamMeta: TeamMeta;
  rightSide?: boolean;
  fullWidth?: boolean;
}

function TeamRow({
  team,
  matchId,
  slot,
  isSelected,
  isOfficialWinner,
  canPick,
  onPick,
  teamMeta,
  rightSide = false,
  fullWidth = false,
}: TeamRowProps) {
  if (!team) {
    return (
      <div
        className={cn(
          "text-slate-500 bg-slate-800/55 flex items-center gap-1.5",
          fullWidth ? "px-3 py-3 text-xs" : "px-1.5 py-1.5 text-[10px]",
        )}
      >
        <div className="w-2.5 h-2.5 bg-slate-600/70 rounded-full" />
        <span className="tracking-wide">TBD</span>
      </div>
    );
  }

  const colorClass =
    isOfficialWinner && isSelected
      ? "bg-emerald-600 text-white font-semibold"
      : isOfficialWinner
        ? "bg-amber-500/20 text-amber-200 font-medium"
        : isSelected
          ? "bg-slate-700/60 text-slate-400"
          : canPick
            ? "bg-slate-800 hover:bg-slate-700 text-slate-100"
            : "bg-slate-800/70 text-slate-300";

  return (
    <button
      data-testid={`pick-${matchId}-${slot}`}
      onClick={onPick}
      disabled={!canPick}
      className={cn(
        "w-full text-left transition-colors duration-150 flex items-center gap-1.5",
        fullWidth
          ? "px-3 py-3 text-sm"
          : "px-1.5 py-1.5 text-[10px] md:text-[11px]",
        colorClass,
      )}
    >
      <TeamLogo team={team} size={fullWidth ? 18 : 12} teamMeta={teamMeta} />
      <span className="truncate flex-1">{teamLabel(team, teamMeta)}</span>
      {isOfficialWinner && (
        <span className={cn("shrink-0", fullWidth ? "text-xs" : "text-[9px]")}>
          {isSelected ? "✓" : rightSide ? "←" : "→"}
        </span>
      )}
    </button>
  );
}
