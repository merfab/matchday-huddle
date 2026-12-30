import { describe, expect, it } from "vitest";

import { parseManagerId } from "./fpl";

describe("parseManagerId", () => {
  it("accepts a bare ID", () => {
    expect(parseManagerId(" 12345 ")).toBe("12345");
  });

  it("extracts the ID from a pasted FPL link", () => {
    expect(
      parseManagerId("https://fantasy.premierleague.com/entry/12345/event/7"),
    ).toBe("12345");
    expect(parseManagerId("fantasy.premierleague.com/entry/987/history")).toBe(
      "987",
    );
  });

  it("rejects input without an ID", () => {
    expect(parseManagerId("https://fantasy.premierleague.com/my-team")).toBe(
      null,
    );
    expect(parseManagerId("abc")).toBe(null);
    expect(parseManagerId("/leagues/123/standings")).toBe(null);
    expect(parseManagerId("123 45")).toBe(null);
    expect(parseManagerId("")).toBe(null);
  });
});
