import type { Fixture } from "@/types";

import { LIVE_STATUSES, kickoffZone } from "./matches";
import { dateKeyInTimeZone, formatDateTimeInTimeZone } from "./timezone";

const DAYS_AHEAD = 6;
const LONGEST_MATCH_MS = 4 * 60 * 60_000;

function addDays(day: string, count: number): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export interface MatchDay<T> {
  key: string;
  label: string;
  date: string;
  matches: T[];
}

// Yesterday and today, then each day of the coming week that has matches, in the visitor's zone.
export function groupMatchDays<T extends Fixture>(
  matches: T[],
  timeZone: string,
  now: number,
): MatchDay<T>[] {
  const today = dateKeyInTimeZone(new Date(now), timeZone);
  const names: Record<string, string> = {
    [addDays(today, -1)]: "Yesterday",
    [today]: "Today",
    [addDays(today, 1)]: "Tomorrow",
  };
  const byDay = new Map<string, T[]>([
    [addDays(today, -1), []],
    [today, []],
  ]);
  for (const saved of matches) {
    // A page or tab from hours ago still calls its matches live.
    const isOver =
      LIVE_STATUSES.has(saved.status) &&
      now - Date.parse(saved.date) > LONGEST_MATCH_MS;
    const match = isOver ? { ...saved, status: "TIMED" } : saved;
    const key = dateKeyInTimeZone(
      match.date,
      kickoffZone(match.status, timeZone),
    );
    byDay.set(key, [...(byDay.get(key) ?? []), match]);
  }
  return [...byDay]
    .filter(
      ([key]) => key >= addDays(today, -1) && key <= addDays(today, DAYS_AHEAD),
    )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, dayMatches]) => {
      const date = formatDateTimeInTimeZone(key, "UTC", {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      return { key, label: names[key] ?? date, date, matches: dayMatches };
    });
}

// A match can run past midnight, so a day with live matches comes before today.
export function openingDay<T extends Fixture>(
  days: MatchDay<T>[],
): MatchDay<T> {
  const [, today] = days;
  return (
    days.find((d) => d.matches.some((m) => LIVE_STATUSES.has(m.status))) ??
    days.slice(1).find((d) => d.matches.length > 0) ??
    today
  );
}

export function byLiveThenKickoff(a: Fixture, b: Fixture): number {
  return (
    Number(LIVE_STATUSES.has(b.status)) - Number(LIVE_STATUSES.has(a.status)) ||
    a.date.localeCompare(b.date) ||
    // The provider's order changes from one refresh to the next.
    a.id - b.id
  );
}

const OFF_STATUSES = new Set(["POSTPONED", "CANCELLED"]);

// The club's live match, else its first from today on, else yesterday's result.
export function clubMatch<T extends Fixture>(
  [yesterday, ...fromToday]: MatchDay<T>[],
  clubId: number,
): { match: T; label: string } | undefined {
  const found = [...fromToday, yesterday].flatMap(({ label, matches }) =>
    matches
      .filter((m) => [m.home_team_id, m.away_team_id].includes(clubId))
      .map((match) => ({ match, label })),
  );
  return (
    found.find(({ match }) => LIVE_STATUSES.has(match.status)) ??
    found.find(({ match }) => !OFF_STATUSES.has(match.status)) ??
    found[0]
  );
}
