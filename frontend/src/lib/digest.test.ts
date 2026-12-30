import { describe, expect, it } from "vitest";

import { freshDigest, isDigestFresh, parseDigest } from "./digest";

describe("parseDigest", () => {
  it("parses a story bullet into lead, body, and league", () => {
    const [story] = parseDigest(
      "# Soccer Brief: 2026-09-26\n\n## Top stories\n\n- **Brentford in talks with Schade.** He has three Premier League goals.",
    );
    expect(story).toEqual({
      lead: "Brentford in talks with Schade",
      body: "He has three Premier League goals.",
      league: "Premier League",
    });
  });

  it("leaves league unset when the body names none", () => {
    const [story] = parseDigest(
      "## Top stories\n\n- **FIFA reform call.** Leagues unite.",
    );
    expect(story.league).toBeUndefined();
  });

  it("labels the league mentioned first, not the first in the list", () => {
    const [story] = parseDigest(
      "## Top stories\n\n- **Leverkusen sign Schade.** The Bundesliga side beat Premier League interest.",
    );
    expect(story.league).toBe("Bundesliga");
  });

  it("accepts '*' bullets", () => {
    const stories = parseDigest(
      "## Top stories\n\n* **Ward returns.** Liverpool.",
    );
    expect(stories.map((s) => s.lead)).toEqual(["Ward returns"]);
  });

  it("skips results and fixtures sections from older briefs", () => {
    const stories = parseDigest(
      [
        "## Yesterday's results",
        "- **Sunderland 0–2 Arsenal.** Premier League away win.",
        "## Today's fixtures",
        "No matches scheduled.",
        "## Top stories",
        "- **Ward returns to Liverpool.** Sporting director.",
      ].join("\n\n"),
    );
    expect(stories.map((s) => s.lead)).toEqual(["Ward returns to Liverpool"]);
  });

  it("returns [] when there are no story bullets", () => {
    expect(parseDigest("## Top stories\n\nNo standout story today.")).toEqual(
      [],
    );
    expect(parseDigest("")).toEqual([]);
  });
});

describe("freshDigest", () => {
  const now = new Date("2026-09-26T10:00:00Z");

  it("keeps a recent brief with content", () => {
    const d = { date: "2026-09-26", brief_markdown: "## Top stories" };
    expect(freshDigest(d, now)).toBe(d);
  });

  it("drops stale, empty or missing briefs", () => {
    expect(
      freshDigest({ date: "2026-09-20", brief_markdown: "x" }, now),
    ).toBeNull();
    expect(
      freshDigest({ date: "2026-09-26", brief_markdown: null }, now),
    ).toBeNull();
    expect(freshDigest(null, now)).toBeNull();
  });
});

describe("isDigestFresh", () => {
  const now = new Date("2026-09-26T10:00:00Z");

  it("accepts today's and yesterday's brief", () => {
    expect(isDigestFresh("2026-09-26", now)).toBe(true);
    expect(isDigestFresh("2026-09-25", now)).toBe(true);
  });

  it("rejects a brief from two or more days ago", () => {
    expect(isDigestFresh("2026-09-24", now)).toBe(false);
    expect(isDigestFresh("2026-09-13", now)).toBe(false);
  });

  it("flips at UTC midnight", () => {
    expect(
      isDigestFresh("2026-09-25", new Date("2026-09-26T23:59:59.999Z")),
    ).toBe(true);
    expect(isDigestFresh("2026-09-24", new Date("2026-09-26T00:00:00Z"))).toBe(
      false,
    );
  });

  it("rejects an unparseable date", () => {
    expect(isDigestFresh("not-a-date", now)).toBe(false);
  });
});
