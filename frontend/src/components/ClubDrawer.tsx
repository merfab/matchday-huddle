"use client";

import { useState } from "react";

import Image from "next/image";

import {
  ClubSnapshot,
  MatchLists,
  POSITION_GROUPS,
  clubMeta,
} from "@/components/ClubParts";
import {
  DrawerHeader,
  DrawerMessage,
  DrawerSkeleton,
} from "@/components/DrawerPanel";
import { FavouriteButton } from "@/components/FavouriteClub";
import { ProfileLink } from "@/components/ProfileLink";
import { StaleNotice, TryAgain } from "@/components/StatusMessage";
import { getClub } from "@/lib/api";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/people";
import { getDisplayName } from "@/lib/teamNames";
import { useLoad } from "@/lib/useLoad";

type Tab = "squad" | "matches";

interface ClubDrawerProps {
  teamId: number;
  onClose: () => void;
  onPlayerClick: (id: number, name: string) => void;
}

export function ClubDrawer({
  teamId,
  onClose,
  onPlayerClick,
}: ClubDrawerProps) {
  const { data, isLoading, hasError, retry } = useLoad(getClub, teamId);
  const [tab, setTab] = useState<Tab>("squad");
  const team = data?.team;
  const matches = data?.matches;

  return (
    <div className="flex h-full flex-col">
      <DrawerHeader title="Club" onClose={onClose} />
      {isLoading ? (
        <DrawerSkeleton />
      ) : hasError ? (
        <DrawerMessage>
          Couldn&apos;t load this club.
          <TryAgain onClick={retry} />
        </DrawerMessage>
      ) : !team ? (
        <DrawerMessage>Team not found</DrawerMessage>
      ) : (
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-6 scrollbar-thin">
          <div className="flex items-center gap-4">
            <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-white/6 p-2">
              {team.crest && (
                <Image
                  src={team.crest}
                  alt=""
                  width={52}
                  height={52}
                  className="object-contain"
                />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold leading-tight text-white">
                {getDisplayName(team.name)}
              </h2>
              <p className="mt-1 text-xs text-slate-400">{clubMeta(team)}</p>
            </div>
            <FavouriteButton club={team} />
          </div>

          {matches ? (
            <ClubSnapshot
              teamId={teamId}
              {...matches}
              isStale={matches.isStale || Boolean(team.stale)}
              isCompact
            />
          ) : (
            <>
              {team.stale && <StaleNotice />}
              <p className="text-sm text-slate-400">
                Couldn&apos;t load this club&apos;s matches.{" "}
                <TryAgain onClick={retry} />
              </p>
            </>
          )}

          <div role="group" aria-label="Club sections" className="flex gap-1">
            {(["squad", "matches"] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "rounded-full px-4 py-1.5 text-xs font-semibold transition",
                  tab === t
                    ? "bg-accent-500/25 text-white ring-1 ring-accent-400/40"
                    : "text-slate-400 hover:bg-white/5 hover:text-white",
                )}
              >
                {t === "squad" ? `Squad (${team.squad.length})` : "Matches"}
              </button>
            ))}
          </div>

          {tab === "squad" ? (
            <div className="space-y-5">
              {POSITION_GROUPS.map((group) => {
                const players = team.squad.filter((p) =>
                  group.match.test(p.position ?? ""),
                );
                return (
                  players.length > 0 && (
                    <section key={group.label}>
                      <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                        {group.label}
                      </h3>
                      {players.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => onPlayerClick(p.id, p.name)}
                          className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-white/5"
                        >
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/6 text-[11px] font-bold text-slate-300">
                            {p.shirtNumber ?? initials(p.name)}
                          </span>
                          <span className="flex-1 truncate text-sm text-slate-200">
                            {p.name}
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-500">
                            {p.nationality}
                          </span>
                        </button>
                      ))}
                    </section>
                  )
                );
              })}
            </div>
          ) : (
            matches && <MatchLists teamId={teamId} {...matches} isCompact />
          )}

          <ProfileLink
            href={`/club/${team.id}`}
            className="block text-center text-sm font-medium text-accent-300 hover:text-accent-200"
          >
            Open club page
          </ProfileLink>
        </div>
      )}
    </div>
  );
}
