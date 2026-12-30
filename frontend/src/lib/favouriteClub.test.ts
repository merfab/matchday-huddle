import { describe, expect, it } from "vitest";

import { parseFavourite } from "./favouriteClub";

describe("parseFavourite", () => {
  it("reads a saved club", () => {
    expect(parseFavourite('{"id":57,"name":"Arsenal FC"}')).toEqual({
      id: 57,
      name: "Arsenal FC",
    });
  });

  it("treats a missing or damaged value as no favourite", () => {
    for (const stored of [null, "", "{oops", "null", "57", '{"id":"57"}']) {
      expect(parseFavourite(stored), String(stored)).toBeNull();
    }
  });
});
