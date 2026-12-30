import { describe, expect, it } from "vitest";

import { roundLabel, statusLabel } from "./matches";

describe("statusLabel", () => {
  it("labels live and finished matches", () => {
    expect(statusLabel("IN_PLAY", null, 67)).toBe("67'");
    expect(statusLabel("IN_PLAY")).toBe("Live");
    expect(statusLabel("PAUSED")).toBe("HT");
    expect(statusLabel("FINISHED", "REGULAR")).toBe("FT");
    expect(statusLabel("FINISHED", "EXTRA_TIME")).toBe("AET");
    expect(statusLabel("FINISHED", "PENALTY_SHOOTOUT")).toBe("Pens");
  });

  it("returns null before kickoff", () => {
    expect(statusLabel("TIMED")).toBeNull();
    expect(statusLabel("SCHEDULED")).toBeNull();
  });
});

describe("roundLabel", () => {
  it("prefers matchday for league rounds and words for knockouts", () => {
    expect(roundLabel("REGULAR_SEASON", 5)).toBe("Matchday 5");
    expect(roundLabel("LEAGUE_STAGE", 3)).toBe("Matchday 3");
    expect(roundLabel("LAST_16", null)).toBe("Last 16");
    expect(roundLabel(null, null)).toBeNull();
  });
});
