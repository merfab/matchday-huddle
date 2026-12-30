import { describe, expect, it } from "vitest";

import { deriveFromPathname } from "./PageContext";

describe("deriveFromPathname", () => {
  it("returns home for null or empty input", () => {
    expect(deriveFromPathname(null)).toEqual({ page: "home" });
    expect(deriveFromPathname(undefined)).toEqual({ page: "home" });
    expect(deriveFromPathname("")).toEqual({ page: "home" });
  });

  it("recognizes top-level routes", () => {
    expect(deriveFromPathname("/standings")).toEqual({
      page: "standings dashboard",
    });
    expect(deriveFromPathname("/matches")).toEqual({ page: "all matches" });
    expect(deriveFromPathname("/bracket")).toEqual({
      page: "World Cup bracket",
    });
    expect(deriveFromPathname("/news")).toEqual({ page: "news" });
    expect(deriveFromPathname("/fpl")).toEqual({
      page: "Fantasy Premier League",
    });
    expect(deriveFromPathname("/worldcup")).toEqual({ page: "World Cup hub" });
  });

  it("matches nested standings/bracket routes", () => {
    expect(deriveFromPathname("/standings/premier_league")).toEqual({
      page: "standings dashboard",
    });
    expect(deriveFromPathname("/bracket/leaderboard")).toEqual({
      page: "World Cup bracket",
    });
  });

  it("recognizes parameterized club and player routes", () => {
    expect(deriveFromPathname("/club/64")).toEqual({ page: "club profile" });
    expect(deriveFromPathname("/player/9999")).toEqual({
      page: "player profile",
    });
  });

  it("falls back to home for unknown paths", () => {
    expect(deriveFromPathname("/something-new")).toEqual({ page: "home" });
    expect(deriveFromPathname("/api/whatever")).toEqual({ page: "home" });
  });
});
