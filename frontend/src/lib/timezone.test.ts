import { afterEach, describe, expect, it, vi } from "vitest";

import type { Fixture } from "@/types";

import {
  dateKeyInTimeZone,
  formatDateTimeInTimeZone,
  getTimeZoneLabel,
  getTimeZoneShortLabel,
  groupByDate,
} from "./timezone";

const SAMPLE = new Date("2026-05-15T18:00:00Z");

describe("getTimeZoneLabel", () => {
  it("falls back to 'Local time' for null or invalid zones", () => {
    expect(getTimeZoneLabel(null)).toBe("Local time");
    expect(getTimeZoneLabel("Not/AReal_TZ")).toBe("Local time");
  });

  it("appends the abbreviation for a valid zone", () => {
    const out = getTimeZoneLabel("America/New_York", SAMPLE);
    expect(out.startsWith("America/New_York (")).toBe(true);
    expect(out.endsWith(")")).toBe(true);
  });
});

describe("getTimeZoneShortLabel", () => {
  it("returns 'local' for null or invalid zones", () => {
    expect(getTimeZoneShortLabel(null)).toBe("local");
    expect(getTimeZoneShortLabel("Not/AReal_TZ")).toBe("local");
  });

  it("returns the short abbreviation for a valid zone", () => {
    // The exact abbreviation depends on DST, but it should be non-empty and short.
    const out = getTimeZoneShortLabel("Europe/London", SAMPLE);
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(8);
  });
});

describe("formatDateTimeInTimeZone", () => {
  it("renders in the requested zone when valid", () => {
    const out = formatDateTimeInTimeZone(SAMPLE, "UTC", {
      hour: "numeric",
      minute: "2-digit",
      hour12: false,
    });
    expect(out).toContain("18:00");
  });

  it("falls back to local formatting for invalid zones", () => {
    const out = formatDateTimeInTimeZone(SAMPLE, "Not/AReal_TZ", {
      hour: "numeric",
      minute: "2-digit",
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("dateKeyInTimeZone", () => {
  it("returns yyyy-mm-dd in the requested zone", () => {
    expect(dateKeyInTimeZone(SAMPLE, "UTC")).toBe("2026-05-15");
    // Tokyo is +9 — at 18:00 UTC it's already 03:00 next day.
    expect(dateKeyInTimeZone(SAMPLE, "Asia/Tokyo")).toBe("2026-05-16");
  });
});

describe("groupByDate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const at = (id: number, date: string) => ({ id, date }) as Fixture;
  // 02:00 UTC on the 27th is still the evening of the 26th in Denver.
  const fixtures = [
    at(1, "2026-12-27T02:00:00Z"),
    at(2, "2026-12-28T15:00:00Z"),
  ];

  it("uses absolute UTC dates until the browser's zone is known", () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T01:00:00Z") });
    expect(Object.keys(groupByDate(fixtures, "UTC", false))).toEqual([
      "Sun, Dec 27",
      "Mon, Dec 28",
    ]);
  });

  it("keeps an unconfirmed kickoff on its own date", () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T01:00:00Z") });
    const unconfirmed = {
      ...at(5, "2027-01-17T00:00:00Z"),
      status: "SCHEDULED",
    };
    expect(
      Object.keys(groupByDate([unconfirmed], "America/Denver", true)),
    ).toEqual(["Sun, Jan 17"]);
  });

  it("labels yesterday and tomorrow in the visitor's zone", () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T20:00:00Z") });
    const days = [at(3, "2026-12-26T20:00:00Z"), at(4, "2026-12-28T20:00:00Z")];
    expect(Object.keys(groupByDate(days, "America/Denver", true))).toEqual([
      "Yesterday",
      "Tomorrow",
    ]);
  });

  it("labels days relative to the visitor's zone once known", () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T01:00:00Z") });
    expect(Object.keys(groupByDate(fixtures, "America/Denver", true))).toEqual([
      "Today",
      "Mon, Dec 28",
    ]);
  });
});
