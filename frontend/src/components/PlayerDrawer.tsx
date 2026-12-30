"use client";

import {
  DrawerHeader,
  DrawerMessage,
  DrawerSkeleton,
} from "@/components/DrawerPanel";
import { PlayerMeta, PlayerSeasonStats } from "@/components/PlayerParts";
import { ProfileLink } from "@/components/ProfileLink";
import { StaleNotice, TryAgain } from "@/components/StatusMessage";
import { getPlayer } from "@/lib/api";
import { initials, isPlayerStale, playerClub } from "@/lib/people";
import { getDisplayName } from "@/lib/teamNames";
import { useLoad } from "@/lib/useLoad";

interface PlayerDrawerProps {
  playerId: number;
  onClose: () => void;
  onClubClick: (id: number, name: string) => void;
}

export function PlayerDrawer({
  playerId,
  onClose,
  onClubClick,
}: PlayerDrawerProps) {
  const {
    data: player,
    isLoading,
    hasError,
    retry,
  } = useLoad(getPlayer, playerId);

  const club = player && playerClub(player);

  return (
    <div className="flex h-full flex-col">
      <DrawerHeader title="Player" onClose={onClose} />
      {isLoading ? (
        <DrawerSkeleton />
      ) : hasError ? (
        <DrawerMessage>
          Couldn&apos;t load this player.
          <TryAgain onClick={retry} />
        </DrawerMessage>
      ) : !player ? (
        <DrawerMessage>Player not found</DrawerMessage>
      ) : (
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-6 scrollbar-thin">
          {isPlayerStale(player) && <StaleNotice />}
          <div className="flex items-start gap-4">
            <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-accent-500/40 to-slate-800 text-2xl font-black text-white">
              {player.shirtNumber ?? initials(player.name)}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold leading-tight text-white">
                {player.name}
              </h2>
              <PlayerMeta player={player} clubName={club?.name} />
            </div>
          </div>

          {club && (
            <button
              type="button"
              onClick={() => onClubClick(club.id, club.name)}
              className="flex w-full items-center justify-between rounded-xl border border-white/8 bg-white/3 px-4 py-3 text-sm text-slate-200 transition hover:border-accent-400/30 hover:text-white"
            >
              {getDisplayName(club.name)}
              <span className="text-slate-500">View club →</span>
            </button>
          )}

          <PlayerSeasonStats stats={player.seasonStats} headingLevel="h3" />

          <ProfileLink
            href={`/player/${player.id}${club ? `?club=${club.id}&clubName=${encodeURIComponent(club.name)}` : ""}`}
            className="block text-center text-sm font-medium text-accent-300 hover:text-accent-200"
          >
            Open full profile
          </ProfileLink>
        </div>
      )}
    </div>
  );
}
