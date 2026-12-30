import { describe, expect, it } from "vitest";

import {
  calculateAge,
  formatBirthDate,
  initials,
  playerClub,
  positionLabel,
} from "./people";

describe("people", () => {
  it("maps Football-Data sections to readable positions", () => {
    expect(positionLabel("Offence")).toBe("Forward");
    expect(positionLabel("Goalkeeper")).toBe("Goalkeeper");
    expect(positionLabel("Centre-Back")).toBe("Centre-Back");
    expect(positionLabel(null)).toBe("");
  });

  it("builds initials from up to two words", () => {
    expect(initials("Kepa Arrizabalaga")).toBe("KA");
    expect(initials("Rodri")).toBe("R");
    expect(initials("Frenkie de Jong")).toBe("FJ");
    expect(initials("Virgil van Dijk")).toBe("VD");
  });

  it("does not shift birthdays by timezone", () => {
    expect(calculateAge("1985-02-05", new Date("2026-02-04T23:00:00Z"))).toBe(
      40,
    );
    expect(calculateAge("1985-02-05", new Date("2026-02-05T00:00:00Z"))).toBe(
      41,
    );
    expect(formatBirthDate("1985-02-05")).toBe("Feb 5, 1985");
  });

  it("prefers the scorer-list club and never shows a national team", () => {
    const egypt = { id: 825, name: "Egypt" };
    expect(
      playerClub({
        nationality: "Egypt",
        currentTeam: egypt,
        seasonStats: [{ team_id: 64, team: "Liverpool FC" }],
      }),
    ).toEqual({ id: 64, name: "Liverpool FC" });
    expect(
      playerClub({ nationality: "Egypt", currentTeam: egypt, seasonStats: [] }),
    ).toBeNull();
  });
});
