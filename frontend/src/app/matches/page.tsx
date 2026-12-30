import type { Metadata } from "next";

import { type AllMatches, getAllMatches } from "@/lib/api";
import { noneOrKeepLastPage } from "@/lib/isr";

import { MatchesClient } from "./MatchesClient";

export const metadata: Metadata = {
  title: "Today's football matches and live scores",
  description:
    "Every match today, yesterday and in the week ahead in the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League, with live scores.",
};

async function getInitialData(): Promise<AllMatches | null> {
  try {
    return await getAllMatches({ signal: AbortSignal.timeout(8000) });
  } catch (error) {
    return noneOrKeepLastPage(error);
  }
}

export default async function MatchesPage() {
  return <MatchesClient initialData={await getInitialData()} />;
}
