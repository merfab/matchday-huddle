import { kickoffZone } from "./matches";

export interface ClubMatch {
  id: number;
  date: string;
  status: string;
  homeTeam: { id: number; name: string };
  awayTeam: { id: number; name: string };
  score: {
    fullTime: { home: number | null; away: number | null };
    penalties?: { home: number | null; away: number | null } | null;
  };
  competition: { name: string };
}

export type Result = "W" | "D" | "L";

// Football-Data competition names → our league ids, for the league-position lookup.
const DOMESTIC_LEAGUES: Record<string, string> = {
  "Premier League": "premier_league",
  "Primera Division": "la_liga",
  Bundesliga: "bundesliga",
  "Serie A": "serie_a",
  "Ligue 1": "ligue_1",
};

export function domesticLeague(matches: ClubMatch[]): string | undefined {
  return matches.map((m) => DOMESTIC_LEAGUES[m.competition.name]).find(Boolean);
}

export function matchResult(m: ClubMatch, teamId: number): Result | null {
  const { home, away } = m.score?.fullTime ?? {};
  if (home == null || away == null) {
    return null;
  }
  const [us, them] = m.homeTeam.id === teamId ? [home, away] : [away, home];
  return us > them ? "W" : us < them ? "L" : "D";
}

// `recent` arrives oldest-first, so the last five read left-to-right with the latest last.
export function recentForm(
  recent: ClubMatch[],
  teamId: number,
): (Result | null)[] {
  return recent.slice(-5).map((m) => matchResult(m, teamId));
}

export function ordinal(n: number): string {
  const suffix =
    n % 100 >= 11 && n % 100 <= 13
      ? "th"
      : (({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ??
        "th");
  return `${n}${suffix}`;
}

const HALF_YEAR_MS = 183 * 24 * 60 * 60 * 1000;

// Within half a year the month alone says which year is meant.
export function shortDate(
  match: { date: string; status: string },
  now = new Date(),
): string {
  const date = new Date(match.date);
  const timeZone = kickoffZone(match.status, undefined);
  const monthDay = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone,
  });
  // Built by hand: ICU versions disagree on the 2-digit year ("24" vs "’24").
  return Math.abs(date.getTime() - now.getTime()) < HALF_YEAR_MS
    ? monthDay
    : `${monthDay}, ’${date.toLocaleDateString("en-US", { year: "numeric", timeZone }).slice(-2)}`;
}
