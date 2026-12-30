import { describe, expect, it } from "vitest";

import type { Fixture } from "@/types";

import {
  byLiveThenKickoff,
  clubMatch,
  groupMatchDays,
  openingDay,
} from "./matchDays";

const at = (id: number, date: string, status = "TIMED") =>
  ({ id, date, status }) as Fixture;
const NOW = Date.parse("2026-12-31T18:00:00Z");

const labels = (matches: Fixture[], zone = "UTC", now = NOW) =>
  groupMatchDays(matches, zone, now).map(
    (d) => `${d.label}: ${d.matches.map((m) => m.id).join()}`,
  );

describe("groupMatchDays", () => {
  it("always offers yesterday and today, then only days with matches", () => {
    expect(
      labels([
        at(1, "2026-12-29T20:00:00Z"),
        at(2, "2027-01-01T15:00:00Z"),
        at(3, "2027-01-06T20:00:00Z"),
        at(4, "2027-01-07T20:00:00Z"),
      ]),
    ).toEqual(["Yesterday: ", "Today: ", "Tomorrow: 2", "Wed, Jan 6: 3"]);
  });

  it("follows the visitor's zone", () => {
    const late = [at(1, "2026-12-31T20:00:00Z")];
    expect(labels(late, "America/Denver")).toEqual(["Yesterday: ", "Today: 1"]);
    // Already 1 January in Tokyo, where the match kicks off at 5am.
    expect(labels(late, "Asia/Tokyo")).toEqual(["Yesterday: ", "Today: 1"]);
  });

  it("keeps an unconfirmed kickoff on its own date", () => {
    expect(
      labels([at(1, "2027-01-02T00:00:00Z", "SCHEDULED")], "America/Denver"),
    ).toEqual(["Yesterday: ", "Today: ", "Sat, Jan 2: 1"]);
  });
});

describe("openingDay", () => {
  const opening = (matches: Fixture[], now = NOW) =>
    openingDay(groupMatchDays(matches, "UTC", now)).label;
  const yesterday = "2026-12-30T23:00:00Z";
  const today = "2026-12-31T15:00:00Z";
  const later = "2027-01-02T15:00:00Z";

  it("is today, or the next day with matches", () => {
    expect(opening([at(1, yesterday), at(2, today), at(3, later)])).toBe(
      "Today",
    );
    expect(opening([at(1, yesterday, "FINISHED"), at(3, later)])).toBe(
      "Sat, Jan 2",
    );
    expect(opening([])).toBe("Today");
  });

  it("stays with a match that is still on after midnight", () => {
    const halfPastMidnight = Date.parse("2026-12-31T00:30:00Z");
    expect(
      opening([at(1, yesterday, "IN_PLAY"), at(2, today)], halfPastMidnight),
    ).toBe("Yesterday");
  });

  it("ignores a live match on a page saved hours ago", () => {
    expect(
      opening([at(1, "2026-12-30T20:00:00Z", "IN_PLAY"), at(2, today)]),
    ).toBe("Today");
  });
});

describe("clubMatch", () => {
  const pick = (matches: Fixture[]) => {
    const own = matches.map((m) => ({
      ...m,
      home_team_id: 1,
      away_team_id: 57,
    }));
    const other = { ...at(99, "2026-12-31T15:00:00Z"), home_team_id: 2 };
    const found = clubMatch(groupMatchDays([other, ...own], "UTC", NOW), 57);
    return found && `${found.label}: ${found.match.id}`;
  };
  const yesterday = at(1, "2026-12-30T15:00:00Z", "FINISHED");
  const today = at(2, "2026-12-31T12:00:00Z", "FINISHED");
  const next = at(3, "2027-01-03T15:00:00Z");

  it("shows today's result until the day is over, then the next match", () => {
    expect(pick([yesterday, today, next])).toBe("Today: 2");
    expect(pick([yesterday, next])).toBe("Sun, Jan 3: 3");
    expect(pick([yesterday])).toBe("Yesterday: 1");
  });

  it("prefers a live match, even one that started yesterday", () => {
    const live = at(4, "2026-12-30T23:00:00Z", "IN_PLAY");
    const now = Date.parse("2026-12-31T00:30:00Z");
    const days = groupMatchDays(
      [live, next].map((m) => ({ ...m, home_team_id: 57 })),
      "UTC",
      now,
    );
    expect(clubMatch(days, 57)?.match.id).toBe(4);
  });

  it("shows a postponed match only when there is no other", () => {
    const postponed = at(5, "2027-01-01T15:00:00Z", "POSTPONED");
    expect(pick([postponed, next])).toBe("Sun, Jan 3: 3");
    expect(pick([postponed])).toBe("Tomorrow: 5");
    expect(pick([])).toBeUndefined();
  });
});

it("puts live matches first, then sorts by kickoff", () => {
  const sorted = [
    at(1, "2026-12-31T20:00:00Z"),
    at(2, "2026-12-31T12:00:00Z", "FINISHED"),
    at(3, "2026-12-31T17:00:00Z", "PAUSED"),
  ].sort(byLiveThenKickoff);
  expect(sorted.map((m) => m.id)).toEqual([3, 2, 1]);
});

it("keeps matches with the same kickoff in one order, however they arrive", () => {
  const [a, b] = [1, 2].map((id) => at(id, "2026-12-31T20:00:00Z"));
  expect([a, b].sort(byLiveThenKickoff)).toEqual([a, b]);
  expect([b, a].sort(byLiveThenKickoff)).toEqual([a, b]);
});
