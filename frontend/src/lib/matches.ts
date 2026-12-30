export const LIVE_STATUSES = new Set([
  "IN_PLAY",
  "PAUSED",
  "EXTRA_TIME",
  "PENALTY_SHOOTOUT",
]);

// SCHEDULED means the time isn't confirmed: it arrives as midnight UTC, so only the UTC date is real.
export function kickoffZone<T>(status: string, timeZone: T): T | "UTC" {
  return status === "SCHEDULED" ? "UTC" : timeZone;
}

const LABELS: Record<string, string> = {
  PAUSED: "HT",
  EXTRA_TIME: "ET",
  PENALTY_SHOOTOUT: "Pens",
  POSTPONED: "Postponed",
  SUSPENDED: "Suspended",
  CANCELLED: "Cancelled",
};

// Short status for a match header; null means "not started" (show the kickoff).
export function statusLabel(
  status: string,
  duration?: string | null,
  minute?: number | null,
): string | null {
  if (status === "IN_PLAY") {
    return minute ? `${minute}'` : "Live";
  }
  if (status === "FINISHED") {
    return duration === "PENALTY_SHOOTOUT"
      ? "Pens"
      : duration === "EXTRA_TIME"
        ? "AET"
        : "FT";
  }
  return LABELS[status] ?? null;
}

// "LAST_16" → "Last 16"; league rounds read better as "Matchday 5".
export function roundLabel(
  stage: string | null,
  matchday: number | null,
): string | null {
  if (!stage || stage === "REGULAR_SEASON" || stage === "LEAGUE_STAGE") {
    return matchday ? `Matchday ${matchday}` : null;
  }
  const words = stage.toLowerCase().replace(/_/g, " ");
  return words[0].toUpperCase() + words.slice(1);
}
