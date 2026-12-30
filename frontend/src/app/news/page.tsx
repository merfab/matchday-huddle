import type { Metadata } from "next";

import {
  type DigestPayload,
  type NewsFeeds,
  getLatestDigest,
  getNewsFeeds,
} from "@/lib/api";
import { freshDigest } from "@/lib/digest";
import { noneOrKeepLastPage } from "@/lib/isr";

import { NewsClient } from "./NewsClient";

export const metadata: Metadata = {
  title: "Football news",
  description:
    "Today's AI briefing plus the latest news, transfers and injuries from BBC, ESPN, the Guardian and Sky Sports, filterable by league.",
};

// Server-fetched so the briefing ships with the page instead of pushing the feed down.
async function getDigest(): Promise<DigestPayload | null> {
  try {
    return await getLatestDigest({ signal: AbortSignal.timeout(4000) });
  } catch (error) {
    return noneOrKeepLastPage(error);
  }
}

// Server-fetched so the articles ship with the page and an API blip can't blank it.
async function getFeeds(): Promise<NewsFeeds | null> {
  try {
    return await getNewsFeeds({ signal: AbortSignal.timeout(8000) });
  } catch (error) {
    return noneOrKeepLastPage(error);
  }
}

export default async function NewsPage() {
  const [digest, feeds] = await Promise.all([getDigest(), getFeeds()]);
  return (
    <NewsClient initialDigest={freshDigest(digest)} initialFeeds={feeds} />
  );
}
