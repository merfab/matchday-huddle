"use client";

import { Suspense } from "react";

import { useParams, useSearchParams } from "next/navigation";

import { PlayerMeta, PlayerSeasonStats } from "@/components/PlayerParts";
import { ProfileLink } from "@/components/ProfileLink";
import { StaleNotice, StatusPage, TryAgain } from "@/components/StatusMessage";
import { useRegisterPageContext } from "@/lib/PageContext";
import { type Player, getPlayer } from "@/lib/api";
import { initials, isPlayerStale, playerClub } from "@/lib/people";
import { getDisplayName } from "@/lib/teamNames";
import { useLoad } from "@/lib/useLoad";

export function PlayerClient({ initial }: { initial?: Player | null }) {
  const playerId = Number(useParams().id);
  const { data, isLoading, hasError, retry } = useLoad(
    getPlayer,
    playerId,
    initial,
  );

  const isRefreshPartial = Boolean(data?.isPartial && initial);
  const player = isRefreshPartial ? initial : data;

  if (isLoading) {
    return <LoadingSkeleton />;
  }
  if (hasError && !player) {
    return (
      <StatusPage title="Something went wrong">
        Couldn&apos;t load this player. <TryAgain onClick={retry} />
      </StatusPage>
    );
  }
  if (!player) {
    return <StatusPage title="Player not found" />;
  }

  // The saved page can't know the link's club, so it ships with the inferred one.
  const inferred = playerClub(player);
  return (
    <>
      {(hasError || isRefreshPartial || isPlayerStale(player)) && (
        <div className="mx-auto mb-4 max-w-4xl">
          <StaleNotice />
        </div>
      )}
      <Suspense fallback={<PlayerProfile player={player} club={inferred} />}>
        <LinkedPlayerProfile player={player} inferred={inferred} />
      </Suspense>
    </>
  );
}

type PlayerClub = ReturnType<typeof playerClub>;

// A link from a club page carries the club, which beats anything we can infer.
function LinkedPlayerProfile({
  player,
  inferred,
}: {
  player: Player;
  inferred: PlayerClub;
}) {
  const searchParams = useSearchParams();
  const id = searchParams.get("club");
  const club = id
    ? { id: Number(id), name: searchParams.get("clubName") ?? "" }
    : inferred;
  return <PlayerProfile player={player} club={club} />;
}

function PlayerProfile({ player, club }: { player: Player; club: PlayerClub }) {
  useRegisterPageContext("player:current", {
    player: player.name,
    team: club ? getDisplayName(club.name) : undefined,
  });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {club && (
        <ProfileLink
          href={`/club/${club.id}`}
          className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-white"
        >
          ← Back to {getDisplayName(club.name)}
        </ProfileLink>
      )}

      <section className="panel-surface flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
        <div className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl bg-linear-to-br from-accent-500/40 to-slate-800 text-3xl font-black text-white sm:h-24 sm:w-24">
          {player.shirtNumber ?? initials(player.name)}
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-white sm:text-3xl">
            {player.name}
          </h1>
          <PlayerMeta player={player} clubName={club?.name} />
        </div>
      </section>

      {player.seasonStats.length > 0 && (
        <section className="panel-surface p-6">
          <PlayerSeasonStats stats={player.seasonStats} />
        </section>
      )}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="mx-auto max-w-4xl animate-pulse space-y-4">
      <div className="h-4 w-32 rounded-sm bg-white/5" />
      <div className="panel-surface flex gap-5 p-8">
        <div className="h-24 w-24 rounded-2xl bg-white/5" />
        <div className="flex-1 space-y-3">
          <div className="h-7 w-56 rounded-sm bg-white/5" />
          <div className="h-4 w-40 rounded-sm bg-white/5" />
        </div>
      </div>
    </div>
  );
}
