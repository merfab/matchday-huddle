export interface DigestStory {
  lead: string;
  body: string;
  league?: string;
}

export const LEAGUE_LABELS: Record<string, string> = {
  "Premier League": "PL",
  "La Liga": "La Liga",
  Bundesliga: "Bundesliga",
  "Serie A": "Serie A",
  "Ligue 1": "Ligue 1",
  "Champions League": "UCL",
};

const LEAGUES = Object.keys(LEAGUE_LABELS);
const HEADING = /^##\s+(.*\S)\s*$/;
const BULLET = /^[-*]\s+\*\*(.+?)\*\*\s*(.*)$/;
// Pre-2026-09-26 briefs also carried results/fixtures sections.
const MATCH_SECTION = /result|fixture/i;
const DAY_MS = 24 * 60 * 60 * 1000;

function firstLeagueMentioned(text: string): string | undefined {
  return LEAGUES.map((l) => [text.indexOf(l), l] as const)
    .filter(([at]) => at !== -1)
    .sort((a, b) => a[0] - b[0])[0]?.[1];
}

export function parseDigest(markdown: string): DigestStory[] {
  const stories: DigestStory[] = [];
  let isSkipping = false;
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    const heading = line.match(HEADING);
    if (heading) {
      isSkipping = MATCH_SECTION.test(heading[1]);
      continue;
    }
    const bullet = line.match(BULLET);
    if (!bullet || isSkipping) {
      continue;
    }
    const body = bullet[2].trim();
    stories.push({
      lead: bullet[1].trim().replace(/\.$/, ""),
      body,
      league: firstLeagueMentioned(body),
    });
  }
  return stories;
}

export function freshDigest<
  T extends { date: string; brief_markdown: string | null },
>(digest: T | null, now = new Date()): (T & { brief_markdown: string }) | null {
  return digest?.brief_markdown && isDigestFresh(digest.date, now)
    ? (digest as T & { brief_markdown: string })
    : null;
}

export function isDigestFresh(dateIso: string, now = new Date()): boolean {
  return now.getTime() - Date.parse(`${dateIso}T00:00:00Z`) < 2 * DAY_MS;
}
