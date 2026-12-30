import type { Fixture } from "@/types";

import { kickoffZone } from "./matches";

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function detectBrowserTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || !isValidTimeZone(tz)) {
      return null;
    }
    return tz;
  } catch {
    return null;
  }
}

export function getTimeZoneLabel(
  timeZone: string | null,
  at: Date = new Date(),
): string {
  if (!timeZone || !isValidTimeZone(timeZone)) {
    return "Local time";
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(at);
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value;
    return tzPart ? `${timeZone} (${tzPart})` : timeZone;
  } catch {
    return timeZone;
  }
}

export function getTimeZoneShortLabel(
  timeZone: string | null,
  at: Date = new Date(),
): string {
  if (!timeZone || !isValidTimeZone(timeZone)) {
    return "local";
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(at);
    return parts.find((p) => p.type === "timeZoneName")?.value || timeZone;
  } catch {
    return timeZone;
  }
}

export function formatDateTimeInTimeZone(
  value: string | Date,
  timeZone: string | null,
  options: Intl.DateTimeFormatOptions,
): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!timeZone || !isValidTimeZone(timeZone)) {
    return date.toLocaleString("en-US", options);
  }
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(
    date,
  );
}

export function dateKeyInTimeZone(
  value: string | Date,
  timeZone: string | null,
): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone && isValidTimeZone(timeZone) ? timeZone : undefined,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

export function groupByDate(
  fixtures: Fixture[],
  timeZone: string,
  isRelative: boolean,
): Record<string, Fixture[]> {
  const groups: Record<string, Fixture[]> = {};
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const todayKey = dateKeyInTimeZone(today, timeZone);
  const tomorrowKey = dateKeyInTimeZone(tomorrow, timeZone);
  const yesterdayKey = dateKeyInTimeZone(yesterday, timeZone);

  fixtures.forEach((fixture) => {
    const date = new Date(fixture.date);
    const zone = kickoffZone(fixture.status, timeZone);
    const fixtureDayKey = dateKeyInTimeZone(date, zone);

    let dateKey: string;

    if (isRelative && fixtureDayKey === todayKey) {
      dateKey = "Today";
    } else if (isRelative && fixtureDayKey === tomorrowKey) {
      dateKey = "Tomorrow";
    } else if (isRelative && fixtureDayKey === yesterdayKey) {
      dateKey = "Yesterday";
    } else {
      dateKey = formatDateTimeInTimeZone(date, zone, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
    }

    if (!groups[dateKey]) {
      groups[dateKey] = [];
    }
    groups[dateKey].push(fixture);
  });

  return groups;
}
