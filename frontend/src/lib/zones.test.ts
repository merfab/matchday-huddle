import { describe, expect, it } from "vitest";

import type { League } from "@/types";

import { LEAGUE_ZONES, zoneAt } from "./zones";

const labels = (league: League, positions: number[]) =>
  positions.map((p) => zoneAt(LEAGUE_ZONES[league], p)?.label);

describe("zones", () => {
  it("gives the Champions League its own knockout zones", () => {
    expect(labels("champions_league", [1, 8, 9, 24, 25, 36])).toEqual([
      "Last 16",
      "Last 16",
      "Play-offs",
      "Play-offs",
      "Eliminated",
      "Eliminated",
    ]);
  });

  it("marks the places each domestic league position earns", () => {
    expect(labels("premier_league", [1, 4, 5, 6, 17, 18, 20])).toEqual([
      "UCL",
      "UCL",
      "UEL",
      undefined,
      undefined,
      "Rel.",
      "Rel.",
    ]);
    for (const league of ["la_liga", "serie_a"] as const) {
      expect(labels(league, [4, 5, 6, 7, 17, 18, 20])).toEqual([
        "UCL",
        "UEL",
        "UECL",
        undefined,
        undefined,
        "Rel.",
        "Rel.",
      ]);
    }
    expect(labels("bundesliga", [4, 5, 6, 7, 15, 16, 17, 18])).toEqual([
      "UCL",
      "UEL",
      "UECL",
      undefined,
      undefined,
      "Rel. play-off",
      "Rel.",
      "Rel.",
    ]);
    expect(labels("ligue_1", [3, 4, 5, 6, 7, 15, 16, 17, 18])).toEqual([
      "UCL",
      "UCL qualifying",
      "UEL",
      "UECL",
      undefined,
      undefined,
      "Rel. play-off",
      "Rel.",
      "Rel.",
    ]);
  });
});
