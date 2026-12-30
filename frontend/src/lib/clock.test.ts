import { afterEach, describe, expect, it, vi } from "vitest";

import { formatArticleAge, readClock, subscribeClock } from "./clock";

describe("formatArticleAge", () => {
  const at = Date.parse("2026-12-26T18:00:00Z");

  it("renders nothing until the browser clock is known", () => {
    expect(formatArticleAge("2026-12-26T17:30:00Z", null)).toBe("");
  });

  it("renders nothing for a missing or invalid date", () => {
    expect(formatArticleAge("", at)).toBe("");
    expect(formatArticleAge("not a date", at)).toBe("");
  });

  it("counts hours under a day", () => {
    expect(formatArticleAge("2026-12-26T17:30:00Z", at)).toBe("Just now");
    expect(formatArticleAge("2026-12-26T15:00:00Z", at)).toBe("3h ago");
  });

  it("shows a date from a day on", () => {
    expect(formatArticleAge("2026-12-20T12:00:00Z", at)).toMatch(/^Dec \d+$/);
  });
});

describe("subscribeClock", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shares one minute timer and resets when the last subscriber leaves", () => {
    vi.useFakeTimers({ now: new Date("2026-12-26T18:00:00Z") });
    const a = vi.fn();
    const b = vi.fn();
    const stopA = subscribeClock(a);
    const stopB = subscribeClock(b);
    expect(vi.getTimerCount()).toBe(1);
    expect(readClock()).toBe(Date.parse("2026-12-26T18:00:00Z"));

    vi.advanceTimersByTime(60_000);
    expect(readClock()).toBe(Date.parse("2026-12-26T18:01:00Z"));
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(2);

    stopA();
    expect(vi.getTimerCount()).toBe(1);
    stopB();
    expect(vi.getTimerCount()).toBe(0);
    expect(readClock()).toBeNull();

    vi.setSystemTime(new Date("2026-12-27T09:00:00Z"));
    const stopC = subscribeClock(vi.fn());
    expect(readClock()).toBe(Date.parse("2026-12-27T09:00:00Z"));
    stopC();
  });
});
