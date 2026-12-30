import { describe, expect, it } from "vitest";

import { clubMetadata, leagueMetadata, playerMetadata } from "./metadata";

describe("metadata", () => {
  it("names leagues in full, including the Champions League", () => {
    expect(leagueMetadata("la_liga").title).toBe(
      "La Liga table, fixtures and top scorers",
    );
    expect(leagueMetadata("champions_league").title).toBe(
      "Champions League table, fixtures and top scorers",
    );
    expect(leagueMetadata("nope")).toEqual({});
  });

  it("describes a club", () => {
    expect(
      clubMetadata({ name: "FC Barcelona", venue: "Camp Nou" }).description,
    ).toContain("at Camp Nou");
  });

  it("describes a player by position and club, never their national team", () => {
    const meta = playerMetadata({
      name: "Mohamed Salah",
      position: "Offence",
      nationality: "Egypt",
      currentTeam: { id: 825, name: "Egypt" },
      seasonStats: [{ team_id: 64, team: "Liverpool FC" }],
    });
    expect(meta.description).toMatch(/^Mohamed Salah, Forward at Liverpool/);
  });
});
