"use client";

import { formatArticleAge, useNow } from "@/lib/clock";
import { Article } from "@/types";

const SOURCE_COLORS: Record<string, string> = {
  bbc: "bg-red-500/60",
  espn: "bg-orange-500/60",
  guardian: "bg-blue-500/60",
  skysports: "bg-sky-500/60",
};

const SOURCE_LABELS: Record<string, string> = {
  bbc: "BBC",
  espn: "ESPN",
  guardian: "Guardian",
  skysports: "Sky",
};

interface NewsCardProps {
  articles: Article[];
  loading?: boolean;
  title?: string;
  fullHeight?: boolean;
}

export function NewsCard({
  articles,
  loading,
  title = "Latest News",
  fullHeight,
}: NewsCardProps) {
  const now = useNow();
  if (loading) {
    return (
      <div
        className={`panel-surface p-4 flex flex-col ${fullHeight ? "h-full" : ""}`}
      >
        <h3 className="font-semibold mb-3 text-sm">{title}</h3>
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-14 bg-slate-700/50 rounded-lg animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`panel-surface p-4 flex flex-col ${fullHeight ? "h-full" : ""}`}
    >
      <h3 className="font-semibold mb-3 text-sm shrink-0">{title}</h3>
      {articles.length === 0 ? (
        <p className="text-slate-400 text-xs">No articles available</p>
      ) : (
        <div
          className={`space-y-1.5 overflow-y-auto pr-1 scrollbar-thin ${fullHeight ? "flex-1 min-h-0" : "max-h-[320px]"}`}
        >
          {articles.map((article) => {
            const published = formatArticleAge(article.published, now);
            return (
              <a
                key={article.link}
                href={article.link}
                target="_blank"
                rel="noopener noreferrer"
                className="flex gap-2.5 p-2.5 rounded-lg hover:bg-white/5 transition group"
              >
                {/* Source dot */}
                <div
                  className={`w-1 rounded-full shrink-0 mt-1 ${SOURCE_COLORS[article.source] ?? "bg-slate-600"}`}
                />
                <div className="flex-1 min-w-0">
                  <h4 className="text-xs font-medium text-slate-200 line-clamp-2 mb-1 group-hover:text-white transition leading-snug">
                    {article.title}
                  </h4>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span>
                      {SOURCE_LABELS[article.source] ?? article.source}
                    </span>
                    {published && (
                      <>
                        <span>·</span>
                        <span>{published}</span>
                      </>
                    )}
                  </div>
                </div>
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
}
