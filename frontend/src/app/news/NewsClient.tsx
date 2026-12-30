"use client";

import { useState } from "react";

import { DailyDigest } from "@/components/DailyDigest";
import { TryAgain } from "@/components/StatusMessage";
import {
  DigestPayload,
  type NewsFeeds,
  getLatestDigest,
  getNews,
  getNewsFeeds,
} from "@/lib/api";
import { formatArticleAge, useNow } from "@/lib/clock";
import { cn } from "@/lib/cn";
import { freshDigest } from "@/lib/digest";
import { useRefresh } from "@/lib/useRefresh";
import { Article, LEAGUES, League } from "@/types";

const SOURCE_LABELS: Record<string, string> = {
  bbc: "BBC",
  espn: "ESPN",
  guardian: "Guardian",
  skysports: "Sky Sports",
};

type FeedTab = "latest" | "transfers" | "injuries";

const TABS: { id: FeedTab; label: string; emptyText: string }[] = [
  { id: "latest", label: "Latest", emptyText: "No news articles available." },
  {
    id: "transfers",
    label: "Transfers",
    emptyText: "No transfer news available.",
  },
  {
    id: "injuries",
    label: "Injuries",
    emptyText: "No injury news available.",
  },
];

const INITIAL_VISIBLE = 12;

function isBreaking(dateStr: string, now: number | null): boolean {
  if (!dateStr || now === null) {
    return false;
  }
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) {
    return false;
  }
  return now - date.getTime() < 2 * 60 * 60 * 1000;
}

function ArticleMeta({
  article,
  now,
}: {
  article: Article;
  now: number | null;
}) {
  const time = formatArticleAge(article.published, now);
  return (
    <p className="text-xs text-slate-500">
      <span className="font-medium text-slate-400">
        {SOURCE_LABELS[article.source] ?? article.source}
      </span>
      {time && <> · {time}</>}
    </p>
  );
}

function LeadStory({ article, now }: { article: Article; now: number | null }) {
  return (
    <a
      href={article.link}
      target="_blank"
      rel="noopener noreferrer"
      className="panel-surface group block p-6 sm:p-8 transition-colors hover:border-accent-400/30"
    >
      <div className="mb-3 flex items-center gap-2">
        {isBreaking(article.published, now) && (
          <span className="rounded-sm bg-red-500/20 px-2 py-0.5 text-[10px] leading-3 font-bold uppercase tracking-wider text-red-400 ring-1 ring-red-500/30">
            Breaking
          </span>
        )}
        <ArticleMeta article={article} now={now} />
      </div>
      <h2 className="mb-2 text-pretty text-xl font-bold leading-snug text-white transition group-hover:text-violet-200 sm:text-3xl">
        {article.title}
      </h2>
      {article.description && (
        <p className="line-clamp-3 max-w-[75ch] text-sm leading-relaxed text-slate-400 sm:text-base">
          {article.description}
        </p>
      )}
    </a>
  );
}

function FeedItem({ article, now }: { article: Article; now: number | null }) {
  return (
    <a
      href={article.link}
      target="_blank"
      rel="noopener noreferrer"
      className="group -mx-3 block h-full rounded-lg px-3 py-3.5 transition-colors hover:bg-white/3"
    >
      <h3 className="mb-1 text-pretty text-[15px] font-semibold leading-snug text-white transition group-hover:text-violet-200">
        {article.title}
      </h3>
      <ArticleMeta article={article} now={now} />
    </a>
  );
}

function FeedSkeleton() {
  return (
    <div className="grid gap-x-8 md:grid-cols-2">
      {Array.from({ length: INITIAL_VISIBLE }, (_, i) => (
        <div key={i} className="space-y-2 border-t border-white/6 py-3.5">
          <div className="h-4 w-11/12 animate-pulse rounded-sm bg-slate-800/70" />
          <div className="h-3 w-24 animate-pulse rounded-sm bg-slate-800/50" />
        </div>
      ))}
    </div>
  );
}

interface FeedProps {
  feeds: Record<FeedTab, Article[]>;
  isLoading: boolean;
  now: number | null;
}

const LEAGUE_FILTERS = LEAGUES.map((l) => ({ id: l.id, label: l.name }));

function Feed({ feeds, isLoading, now }: FeedProps) {
  const [tab, setTab] = useState<FeedTab | League>("latest");
  const [isExpanded, setIsExpanded] = useState(false);
  const [leagueFeeds, setLeagueFeeds] = useState<
    Partial<Record<League, Article[] | "error">>
  >({});
  const isTypeTab = (id: FeedTab | League): id is FeedTab =>
    TABS.some((t) => t.id === id);
  const listFor = (id: FeedTab | League) => {
    const list = isTypeTab(id) ? feeds[id] : leagueFeeds[id];
    return list === "error" ? undefined : list;
  };
  const hasError = !isTypeTab(tab) && leagueFeeds[tab] === "error";
  const articles = listFor(tab) ?? [];
  const isTabLoading = isLoading || (!hasError && listFor(tab) === undefined);
  const visible = isExpanded ? articles : articles.slice(0, INITIAL_VISIBLE);
  const emptyText =
    TABS.find((t) => t.id === tab)?.emptyText ??
    `No ${LEAGUE_FILTERS.find((f) => f.id === tab)?.label} news right now.`;

  useRefresh(() =>
    Promise.all(
      (Object.keys(leagueFeeds) as League[]).map(async (id) => {
        const { articles } = await getNews(25, id);
        // Losing every story at once means the sources are down, not a quiet league.
        if (articles.length === 0 && leagueFeeds[id]?.length) {
          throw new Error(`No ${id} news available`);
        }
        setLeagueFeeds((prev) => ({ ...prev, [id]: articles }));
      }),
    ),
  );

  const select = (id: FeedTab | League) => {
    setTab(id);
    setIsExpanded(false);
    if (!isTypeTab(id) && (!leagueFeeds[id] || leagueFeeds[id] === "error")) {
      setLeagueFeeds((prev) => ({ ...prev, [id]: undefined }));
      getNews(25, id)
        .then((r) => r.articles)
        .catch((err) => {
          console.error("Failed to fetch league news:", err);
          return "error" as const;
        })
        .then((list) => setLeagueFeeds((prev) => ({ ...prev, [id]: list })));
    }
  };

  return (
    <section className="panel-surface px-5 pb-3 pt-4 sm:px-6">
      <h2 className="sr-only">News feed</h2>
      <div className="-mx-1 flex gap-4 overflow-x-auto pb-3">
        {[
          { label: "Filter by type", items: TABS },
          { label: "Filter by league", items: LEAGUE_FILTERS },
        ].map((group) => (
          <div
            key={group.label}
            role="group"
            aria-label={group.label}
            className="flex shrink-0 gap-1"
          >
            {group.items.map((t) => {
              const isActive = t.id === tab;
              const count = isLoading ? undefined : listFor(t.id)?.length;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => select(t.id)}
                  className={cn(
                    "shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition",
                    isActive
                      ? "bg-accent-500/25 text-white ring-1 ring-accent-400/40"
                      : "text-slate-400 hover:bg-white/5 hover:text-white",
                  )}
                >
                  {t.label}
                  {count !== undefined && (
                    <span
                      className={cn(
                        "ml-1.5 text-xs tabular-nums",
                        isActive ? "text-accent-200" : "text-slate-600",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {isTabLoading ? (
        <FeedSkeleton />
      ) : hasError ? (
        <p className="py-6 text-sm text-slate-500">
          Couldn&apos;t load this news. <TryAgain onClick={() => select(tab)} />
        </p>
      ) : articles.length === 0 ? (
        <p className="py-6 text-sm text-slate-500">{emptyText}</p>
      ) : (
        <ul className="grid gap-x-8 md:grid-cols-2">
          {visible.map((a, i) => (
            <li key={i} className="border-t border-white/6">
              <FeedItem article={a} now={now} />
            </li>
          ))}
        </ul>
      )}

      {!isTabLoading && articles.length > visible.length && (
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="mt-1 w-full rounded-lg border-t border-white/5 py-3 text-sm font-medium text-slate-400 transition hover:bg-white/3 hover:text-white"
        >
          Show {articles.length - visible.length} more
        </button>
      )}
    </section>
  );
}

export function NewsClient({
  initialDigest,
  initialFeeds,
}: {
  initialDigest: (DigestPayload & { brief_markdown: string }) | null;
  initialFeeds: NewsFeeds | null;
}) {
  const [digest, setDigest] = useState(initialDigest);
  const [feeds, setFeeds] = useState(initialFeeds);
  const [hasError, setHasError] = useState(false);
  const now = useNow();

  const loadFeeds = async () => {
    try {
      setFeeds(await getNewsFeeds());
    } catch (err) {
      setHasError(true);
      throw err;
    }
  };

  useRefresh(() =>
    Promise.all([
      loadFeeds(),
      getLatestDigest().then((latest) => setDigest(freshDigest(latest))),
    ]),
  );

  if (hasError && !feeds) {
    return (
      <div className="max-w-360 mx-auto text-center py-16 text-slate-400">
        <div className="text-3xl mb-3">⚠️</div>
        <p>
          Couldn&apos;t load the news.{" "}
          <TryAgain
            onClick={() => {
              setHasError(false);
              loadFeeds().catch((err) =>
                console.error("Failed to fetch news:", err),
              );
            }}
          />
        </p>
      </div>
    );
  }

  const isLoading = feeds === null;
  const { news, transfers, injuries } = feeds ?? {
    news: [],
    transfers: [],
    injuries: [],
  };
  const lead = news[0] ?? null;

  return (
    <div className="max-w-360 mx-auto flex flex-col gap-4 lg:flex-row lg:items-start">
      <h1 className="sr-only">Football News</h1>
      <aside className="empty:hidden lg:order-last lg:sticky lg:top-32 lg:w-104 lg:shrink-0 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto scrollbar-thin">
        {digest && <DailyDigest digest={digest} />}
      </aside>
      <div className="min-w-0 flex-1 space-y-4">
        {isLoading ? (
          <div className="panel-surface h-44 animate-pulse" />
        ) : (
          lead && <LeadStory article={lead} now={now} />
        )}
        <Feed
          feeds={{ latest: news.slice(1), transfers, injuries }}
          isLoading={isLoading}
          now={now}
        />
      </div>
    </div>
  );
}
