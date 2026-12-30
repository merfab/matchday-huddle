import { describe, expect, it, vi } from "vitest";

import {
  ClubMatch,
  domesticLeague,
  ordinal,
  recentForm,
  shortDate,
} from "./clubs";

function match(
  id: number,
  home: number,
  away: number,
  homeId = 1,
  comp = "Premier League",
): ClubMatch {
  return {
    id,
    date: `2026-09-${String(id).padStart(2, "0")}T15:00:00Z`,
    status: "FINISHED",
    homeTeam: { id: homeId, name: "H" },
    awayTeam: { id: homeId === 1 ? 2 : 1, name: "A" },
    score: { fullTime: { home, away } },
    competition: { name: comp },
  };
}

describe("clubs", () => {
  it("reads form oldest to newest from the team's side", () => {
    const recent = [
      match(1, 0, 1),
      match(2, 1, 1),
      match(3, 2, 0),
      match(4, 0, 3, 2),
      match(5, 1, 0),
      match(6, 0, 2),
    ];
    expect(recentForm(recent, 1)).toEqual(["D", "W", "W", "W", "L"]);
  });

  it("finds the domestic league and ignores cups", () => {
    expect(
      domesticLeague([
        match(1, 0, 0, 1, "UEFA Champions League"),
        match(2, 0, 0, 1, "Primera Division"),
      ]),
    ).toBe("la_liga");
    expect(
      domesticLeague([match(1, 0, 0, 1, "UEFA Champions League")]),
    ).toBeUndefined();
  });

  it("adds the year only for dates over half a year away", () => {
    const now = new Date("2026-10-03T12:00:00Z");
    const on = (date: string, status = "TIMED") =>
      shortDate({ date, status }, now);
    expect(on("2026-09-20T12:00:00Z")).toBe("Sep 20");
    expect(on("2024-08-16T12:00:00Z")).toBe("Aug 16, ’24");
    expect(on("2026-01-02T12:00:00Z")).toBe("Jan 2, ’26");
    expect(on("2027-04-03T12:00:00Z")).toBe("Apr 3");
    expect(on("2027-04-05T12:00:00Z")).toBe("Apr 5, ’27");
  });

  it("keeps an unconfirmed kickoff on its own date and year", () => {
    vi.stubEnv("TZ", "America/Denver");
    const match = { date: "2027-01-01T00:00:00Z", status: "SCHEDULED" };
    expect(shortDate(match, new Date("2026-12-01T12:00:00Z"))).toBe("Jan 1");
    expect(shortDate(match, new Date("2026-06-01T12:00:00Z"))).toBe(
      "Jan 1, ’27",
    );
    vi.unstubAllEnvs();
  });

  it("formats ordinals including the teens", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 111].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "111th",
    ]);
  });
});
