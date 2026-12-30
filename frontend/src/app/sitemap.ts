import type { MetadataRoute } from "next";

import { API_BASE } from "@/lib/api";
import { noneOrKeepLastPage } from "@/lib/isr";
import { SITE_URL } from "@/lib/siteUrl";
import { LEAGUES } from "@/types";

export const revalidate = 3600;

interface SearchIds {
  teams: number[];
  players: number[];
}

async function getSearchIds(): Promise<SearchIds | null> {
  try {
    const res = await fetch(`${API_BASE}/api/search/ids`, {
      next: { revalidate },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Search ids fetch failed: ${res.status}`);
    }
    return await res.json();
  } catch (error) {
    return noneOrKeepLastPage(error);
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const ids = await getSearchIds();
  return [
    "/matches",
    ...LEAGUES.map((league) => `/standings/${league.id}`),
    "/news",
    "/fpl",
    "/worldcup",
    ...(ids?.teams ?? []).map((id) => `/club/${id}`),
    ...(ids?.players ?? []).map((id) => `/player/${id}`),
  ].map((path) => ({ url: new URL(path, SITE_URL).href }));
}
