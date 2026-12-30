import type { Metadata } from "next";

import { type DashboardPayload, getDashboard } from "@/lib/api";
import { noneOrKeepLastPage } from "@/lib/isr";
import { leagueMetadata } from "@/lib/metadata";
import { LEAGUES, League } from "@/types";

import { StandingsClient } from "../StandingsClient";

// The leagues are the only valid addresses, so any other one is a real 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return LEAGUES.map(({ id }) => ({ league: id }));
}

async function getInitialData(
  league: League,
): Promise<DashboardPayload | null> {
  try {
    return await getDashboard(league, { signal: AbortSignal.timeout(8000) });
  } catch (error) {
    return noneOrKeepLastPage(error);
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ league: string }>;
}): Promise<Metadata> {
  return leagueMetadata((await params).league);
}

export default async function LeagueStandingsPage({
  params,
}: {
  params: Promise<{ league: string }>;
}) {
  const { league } = await params;
  const initialData = await getInitialData(league as League);
  // Remount per league so each route gets its own fresh SSR data + state.
  return (
    <StandingsClient
      key={league}
      league={league as League}
      initialData={initialData}
    />
  );
}
