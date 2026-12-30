import type { DigestPayload } from "@/lib/api";
import { DigestStory, LEAGUE_LABELS, parseDigest } from "@/lib/digest";

function formatDate(dateIso: string): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  if (isNaN(d.getTime())) {
    return dateIso;
  }
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function DailyDigest({
  digest,
}: {
  digest: DigestPayload & { brief_markdown: string };
}) {
  const stories = parseDigest(digest.brief_markdown);
  if (!stories.length) {
    return null;
  }

  return (
    <section className="panel-surface relative overflow-hidden">
      <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l bg-amber-400/70" />
      <div className="px-5 py-5 sm:px-6">
        <div className="mb-3">
          <span className="text-[10px] uppercase tracking-widest text-slate-500">
            {formatDate(digest.date)} · AI briefing
          </span>
          <h2 className="text-lg font-bold leading-snug text-white sm:text-xl">
            Top stories
          </h2>
        </div>
        <ul className="divide-y divide-white/5">
          {stories.map((story, i) => (
            <li key={i}>
              <Story story={story} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Story({ story }: { story: DigestStory }) {
  return (
    <div className="py-3">
      {story.league && (
        <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300/80">
          {LEAGUE_LABELS[story.league] ?? story.league}
        </span>
      )}
      <h3 className="text-sm font-semibold leading-snug text-white">
        {story.lead}
      </h3>
      {story.body && (
        <p className="mt-1 text-sm leading-relaxed text-slate-400">
          {story.body}
        </p>
      )}
    </div>
  );
}
