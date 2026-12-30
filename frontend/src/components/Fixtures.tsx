"use client";

import { type ReactNode, useSyncExternalStore } from "react";

import Image from "next/image";

import { FavouriteStar } from "@/components/FavouriteClub";
import { ProfileLink } from "@/components/ProfileLink";
import { cn } from "@/lib/cn";
import { useFavouriteClub } from "@/lib/favouriteClub";
import { LIVE_STATUSES, statusLabel } from "@/lib/matches";
import { getDisplayName } from "@/lib/teamNames";
import {
  detectBrowserTimeZone,
  formatDateTimeInTimeZone,
  getTimeZoneShortLabel,
  groupByDate,
} from "@/lib/timezone";
import { Fixture } from "@/types";

const subscribeNever = () => () => {};
// Cached: getSnapshot runs on every render.
let timeZoneCache: string | null | undefined;
const readTimeZone = () => (timeZoneCache ??= detectBrowserTimeZone());

// null on the server and while hydrating, so the server HTML matches
export function useTimeZone(): string | null {
  return useSyncExternalStore(subscribeNever, readTimeZone, () => null);
}

interface FixturesProps {
  header: ReactNode;
  toolbar?: ReactNode;
  fixtures: Fixture[];
  loading?: boolean;
  emptyText?: string;
  onMatchClick?: (id: number) => void;
}

export function Fixtures({
  header,
  toolbar,
  fixtures,
  loading,
  emptyText = "No matches available",
  onMatchClick,
}: FixturesProps) {
  const timeZone = useTimeZone();

  // Until the browser's zone is known (server render, hydration), use UTC and absolute
  // dates: the server's own zone and clock would render text the browser can't match.
  const isZoneKnown = timeZone !== null;
  const zone = timeZone ?? "UTC";
  const groupedFixtures = groupByDate(fixtures, zone, isZoneKnown);

  return (
    <div className="panel-surface flex h-full flex-col p-4">
      <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
        {header}
      </div>
      {toolbar}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-8 bg-slate-700/60 rounded-sm animate-pulse"
            />
          ))}
        </div>
      ) : fixtures.length === 0 ? (
        <p className="text-slate-400 text-xs">{emptyText}</p>
      ) : (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 scrollbar-thin">
          {Object.entries(groupedFixtures).map(([dateKey, matches]) => (
            <div key={dateKey}>
              <div className="text-xs text-slate-400 font-medium uppercase tracking-wide mb-2 pb-1 border-b border-white/10">
                {dateKey}
              </div>
              <div className="space-y-1">
                {matches.map((match) => (
                  <FixtureRow
                    key={match.id}
                    match={match}
                    timeZone={zone}
                    onMatchClick={onMatchClick}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function FixtureRow({
  match,
  timeZone,
  isFlat = false,
  onMatchClick,
}: {
  match: Fixture;
  timeZone: string;
  // Larger, with no box or zone name, for a panel that draws its own lines and names the zone.
  isFlat?: boolean;
  onMatchClick?: (id: number) => void;
}) {
  const favouriteId = useFavouriteClub()?.id;
  const isHomeFavourite = match.home_team_id === favouriteId;
  const isAwayFavourite = match.away_team_id === favouriteId;
  const isFinished = ["FINISHED", "AWARDED"].includes(match.status);
  const isLive = LIVE_STATUSES.has(match.status);
  const isUnconfirmed = match.status === "SCHEDULED";
  const clickable = !!onMatchClick;
  const date = new Date(match.date);
  const timeStr = formatDateTimeInTimeZone(date, timeZone, {
    hour: "numeric",
    minute: "2-digit",
  });
  const utcStr = formatDateTimeInTimeZone(date, "UTC", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const homeName = getDisplayName(match.home_team);
  const awayName = getDisplayName(match.away_team);

  const hasPens = match.home_penalties != null && match.away_penalties != null;
  const [homeTotal, awayTotal] = hasPens
    ? [match.home_penalties!, match.away_penalties!]
    : [match.home_score!, match.away_score!];
  const homeWin = isFinished && homeTotal > awayTotal;
  const awayWin = isFinished && awayTotal > homeTotal;

  const nameClass = isFlat
    ? "line-clamp-2 text-balance wrap-break-word"
    : "truncate";

  const homeContent = (
    <span className="flex items-center justify-end gap-1 sm:gap-1.5">
      {isHomeFavourite && (
        <FavouriteStar
          className={cn("absolute left-0.5 top-0.5", isFlat && "sm:static")}
        />
      )}
      <span className={nameClass}>{homeName}</span>
      <Crest
        crest={match.home_team_crest}
        fallbackId={match.home_team_id}
        isLarge={isFlat}
      />
    </span>
  );

  const awayContent = (
    <span className="flex items-center gap-1 sm:gap-1.5">
      <Crest
        crest={match.away_team_crest}
        fallbackId={match.away_team_id}
        isLarge={isFlat}
      />
      <span className={nameClass}>{awayName}</span>
      {isAwayFavourite && (
        <FavouriteStar
          className={cn("absolute right-0.5 top-0.5", isFlat && "sm:static")}
        />
      )}
    </span>
  );

  const rowClass = cn(
    "relative grid grid-cols-[1fr_auto_1fr] items-center hover:bg-white/10 transition",
    isFlat
      ? "min-h-11 gap-1 px-2 py-1.5 text-xs focus-visible:-outline-offset-2 min-[360px]:gap-2 sm:px-4 sm:text-sm"
      : "gap-2 rounded-sm bg-white/5 px-2 py-1.5 text-xs",
    isLive &&
      (isFlat
        ? "bg-emerald-400/5 hover:bg-emerald-400/10"
        : clickable && "ring-1 ring-emerald-400/20 hover:ring-emerald-400/40"),
    (isHomeFavourite || isAwayFavourite) &&
      "bg-accent-500/20 hover:bg-accent-500/30",
    clickable && "cursor-pointer",
  );

  return (
    <div
      className={rowClass}
      onClick={clickable ? () => onMatchClick!(match.id) : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onMatchClick!(match.id);
              }
            }
          : undefined
      }
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
    >
      {/* Home team */}
      {match.home_team_id && !clickable ? (
        <ProfileLink
          href={`/club/${match.home_team_id}`}
          className={`text-right truncate hover:text-violet-300 transition ${homeWin ? "text-white font-medium" : "text-slate-300"}`}
          title={match.home_team ?? undefined}
          onClick={(e) => e.stopPropagation()}
        >
          {homeContent}
        </ProfileLink>
      ) : match.home_team ? (
        <span
          className={`text-right truncate ${homeWin ? "text-white font-medium" : "text-slate-300"}`}
          title={match.home_team ?? undefined}
        >
          {homeContent}
        </span>
      ) : (
        <span className="text-right text-slate-400 italic">TBD</span>
      )}

      {/* Score/Time: grows for a long zone name such as "GMT+5:30" */}
      <div
        className={cn("w-min min-w-14 text-center", isFlat && "sm:min-w-18")}
      >
        {isFinished ? (
          <span className="flex flex-col items-center">
            <span className="font-bold text-white px-2 py-0.5 bg-slate-700 rounded-sm">
              {match.home_score} - {match.away_score}
            </span>
            {hasPens && (
              <span className="whitespace-nowrap text-slate-400">
                {match.home_penalties}–{match.away_penalties} pens
              </span>
            )}
          </span>
        ) : isLive ? (
          <div className="flex flex-col items-center gap-0.5">
            <span className="font-bold text-white tabular-nums">
              {match.home_score ?? "0"}–{match.away_score ?? "0"}
            </span>
            <span className="text-xs text-emerald-400 font-bold uppercase tracking-wide animate-pulse">
              {statusLabel(match.status)}
            </span>
          </div>
        ) : (
          <span
            className={cn(
              "text-slate-400",
              isFlat && "whitespace-nowrap",
              isFlat &&
                !statusLabel(match.status) &&
                "font-medium text-slate-200",
            )}
            title={
              isUnconfirmed
                ? "Kickoff time to be confirmed"
                : `UTC: ${utcStr} UTC`
            }
          >
            {statusLabel(match.status) ??
              (isUnconfirmed
                ? "TBC"
                : isFlat
                  ? timeStr
                  : `${timeStr} ${getTimeZoneShortLabel(timeZone, date)}`)}
          </span>
        )}
      </div>

      {/* Away team */}
      {match.away_team_id && !clickable ? (
        <ProfileLink
          href={`/club/${match.away_team_id}`}
          className={`truncate hover:text-violet-300 transition ${awayWin ? "text-white font-medium" : "text-slate-300"}`}
          title={match.away_team ?? undefined}
          onClick={(e) => e.stopPropagation()}
        >
          {awayContent}
        </ProfileLink>
      ) : match.away_team ? (
        <span
          className={`truncate ${awayWin ? "text-white font-medium" : "text-slate-300"}`}
          title={match.away_team ?? undefined}
        >
          {awayContent}
        </span>
      ) : (
        <span className="text-slate-400 italic">TBD</span>
      )}
    </div>
  );
}

function Crest({
  crest,
  fallbackId,
  isLarge = false,
}: {
  crest?: string | null;
  fallbackId?: number;
  isLarge?: boolean;
}) {
  const src =
    crest ||
    (fallbackId ? `https://crests.football-data.org/${fallbackId}.png` : "");
  if (!src) {
    return (
      <span
        className={cn(
          "h-4 w-4 shrink-0 rounded-full bg-slate-600",
          isLarge && "sm:h-5 sm:w-5",
        )}
      />
    );
  }

  return (
    <span
      className={cn(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/90 p-px",
        isLarge && "sm:h-5 sm:w-5",
      )}
    >
      <Image
        src={src}
        alt=""
        width={18}
        height={18}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
