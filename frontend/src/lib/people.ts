// Football-Data reports broad sections ("Offence") when no specific position is known.
const POSITION_LABELS: Record<string, string> = {
  Defence: "Defender",
  Midfield: "Midfielder",
  Offence: "Forward",
};

export function positionLabel(position: string | null | undefined): string {
  return position ? (POSITION_LABELS[position] ?? position) : "";
}

// Skips lowercase particles ("de", "van", "da") so Frenkie de Jong is "FJ", not "Fd".
export function initials(name: string): string {
  return (
    name
      .split(" ")
      .filter((part) => part && part[0] !== part[0].toLowerCase())
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || name.slice(0, 1)
  );
}

// Birth dates are calendar dates; compare in UTC so no timezone shifts the day.
export function calculateAge(dateOfBirth: string, today = new Date()): number {
  const birth = new Date(dateOfBirth);
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - birth.getUTCMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getUTCDate() < birth.getUTCDate())
  ) {
    age--;
  }
  return age;
}

export function formatBirthDate(dateOfBirth: string): string {
  return new Date(dateOfBirth).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function isPlayerStale(player: {
  stale?: boolean;
  seasonStats: { stale?: boolean }[];
}): boolean {
  return Boolean(player.stale) || player.seasonStats.some((s) => s.stale);
}

interface ClubRef {
  id: number;
  name: string;
}

// The person record often points at the national team, so prefer the club from the
// scorer lists and never present a national team as the club.
export function playerClub(player: {
  nationality: string;
  currentTeam: ClubRef | null;
  seasonStats: { team_id: number; team: string }[];
}): ClubRef | null {
  const stat = player.seasonStats[0];
  if (stat) {
    return { id: stat.team_id, name: stat.team };
  }
  return player.currentTeam?.name !== player.nationality
    ? player.currentTeam
    : null;
}
