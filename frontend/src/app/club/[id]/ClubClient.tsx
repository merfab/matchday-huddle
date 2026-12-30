"use client";

import { useState } from "react";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";

import {
  ClubSnapshot,
  MatchLists,
  POSITION_GROUPS,
  clubMeta,
  domesticLeague,
} from "@/components/ClubParts";
import { FavouriteButton } from "@/components/FavouriteClub";
import { ProfileLink } from "@/components/ProfileLink";
import { StaleNotice, StatusPage, TryAgain } from "@/components/StatusMessage";
import { useRegisterPageContext } from "@/lib/PageContext";
import { getClub } from "@/lib/api";
import { cn } from "@/lib/cn";
import { initials } from "@/lib/people";
import { getDisplayName } from "@/lib/teamNames";
import { useLoad } from "@/lib/useLoad";

type Tab = "squad" | "matches";

interface Props {
  initial?: Awaited<ReturnType<typeof getClub>>;
}

export function ClubClient({ initial }: Props) {
  const teamId = Number(useParams().id);
  const { data, isLoading, hasError, retry } = useLoad(
    getClub,
    teamId,
    initial,
  );
  const team = data?.team;
  const [tab, setTab] = useState<Tab>("squad");

  useRegisterPageContext(
    "club:team",
    team ? { team: getDisplayName(team.name) } : {},
  );

  if (isLoading) {
    return <LoadingSkeleton />;
  }
  if (hasError && !team) {
    return (
      <StatusPage title="Something went wrong">
        Couldn&apos;t load this club. <TryAgain onClick={retry} />
      </StatusPage>
    );
  }
  if (!team) {
    return <StatusPage title="Team not found" />;
  }

  const matches = data.matches ?? initial?.matches ?? null;
  const league = domesticLeague([
    ...(matches?.recent ?? []),
    ...(matches?.upcoming ?? []),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {league && (
        <Link
          href={`/standings/${league}`}
          className="inline-flex text-sm text-slate-400 hover:text-white"
        >
          ← Back to the table
        </Link>
      )}

      <section className="panel-surface space-y-6 p-6 sm:p-8">
        <div className="flex items-center gap-5">
          <div className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl bg-white/6 p-3">
            {team.crest && (
              <Image
                src={team.crest}
                alt=""
                width={64}
                height={64}
                className="object-contain"
              />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-white sm:text-3xl">
              {getDisplayName(team.name)}
            </h1>
            <p className="mt-1 text-sm text-slate-400">{clubMeta(team)}</p>
          </div>
          <FavouriteButton club={team} />
        </div>
        {matches ? (
          <ClubSnapshot
            teamId={teamId}
            {...matches}
            isStale={
              matches.isStale ||
              Boolean(team.stale) ||
              hasError ||
              !data.matches
            }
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
      </section>

      <div role="group" aria-label="Club sections" className="flex gap-1">
        {(["squad", "matches"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-semibold capitalize transition",
              tab === t
                ? "bg-accent-500/25 text-white ring-1 ring-accent-400/40"
                : "text-slate-400 hover:bg-white/5 hover:text-white",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "squad" ? (
        <div className="space-y-6">
          {POSITION_GROUPS.map((group) => {
            const players = team.squad.filter((p) =>
              group.match.test(p.position ?? ""),
            );
            return (
              players.length > 0 && (
                <section key={group.label}>
                  <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {group.label}
                  </h2>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {players.map((p) => (
                      <ProfileLink
                        key={p.id}
                        href={`/player/${p.id}?club=${team.id}&clubName=${encodeURIComponent(team.name)}`}
                        className="panel-surface flex items-center gap-3 p-3 transition hover:border-accent-400/30"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/6 text-xs font-bold text-slate-300">
                          {p.shirtNumber ?? initials(p.name)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-white">
                            {p.name}
                          </span>
                          <span className="block text-xs text-slate-500">
                            {p.nationality}
                          </span>
                        </span>
                      </ProfileLink>
                    ))}
                  </div>
                </section>
              )
            );
          })}
        </div>
      ) : (
        matches && <MatchLists teamId={teamId} {...matches} />
      )}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="mx-auto max-w-5xl animate-pulse space-y-4">
      <div className="h-4 w-28 rounded-sm bg-white/5" />
      <div className="panel-surface flex gap-5 p-8">
        <div className="h-20 w-20 rounded-2xl bg-white/5" />
        <div className="flex-1 space-y-3">
          <div className="h-7 w-48 rounded-sm bg-white/5" />
          <div className="h-4 w-64 rounded-sm bg-white/5" />
        </div>
      </div>
    </div>
  );
}
