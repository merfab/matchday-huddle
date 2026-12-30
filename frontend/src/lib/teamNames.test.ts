import { describe, expect, it } from "vitest";

import { getDisplayName } from "./teamNames";

describe("getDisplayName", () => {
  it("returns TBD for empty input", () => {
    expect(getDisplayName(null)).toBe("TBD");
    expect(getDisplayName(undefined)).toBe("TBD");
    expect(getDisplayName("")).toBe("TBD");
  });

  it("uses explicit overrides from the dictionary", () => {
    // These come from TEAM_DISPLAY_NAMES — verify a few canonical entries.
    expect(getDisplayName("BSC Young Boys")).toBe("Young Boys");
    expect(getDisplayName("FC Basel 1893")).toBe("Basel");
    expect(getDisplayName("Racing Club de Lens")).toBe("Lens");
    expect(getDisplayName("SV Werder Bremen")).toBe("Werder Bremen");
    expect(getDisplayName("Paris FC")).toBe("Paris FC");
  });

  it("strips common club-type suffixes when no override matches", () => {
    expect(getDisplayName("Bournemouth FC")).toBe("Bournemouth");
    expect(getDisplayName("West Ham AFC")).toBe("West Ham");
  });

  it("leaves names without recognized suffixes untouched", () => {
    expect(getDisplayName("Bayern München")).toBe("Bayern München");
  });
});
