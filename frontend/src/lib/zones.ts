import type { League } from "@/types";

export interface Zone {
  label: string;
  color: string;
  from: number;
  to: number;
}

const COLORS = {
  UCL: "bg-blue-500",
  "UCL qualifying": "bg-sky-300",
  UEL: "bg-orange-500",
  UECL: "bg-emerald-500",
  "Rel. play-off": "bg-red-300",
  "Rel.": "bg-red-500",
  "Last 16": "bg-blue-500",
  "Play-offs": "bg-orange-500",
  Eliminated: "bg-red-500",
};

function zone(label: keyof typeof COLORS, from: number, to = from): Zone {
  return { label, color: COLORS[label], from, to };
}

// Places for 2026-27; check them each summer. They count league position only: cup winners and
// extra Champions League places can move them down. England's UECL place is the League Cup
// winner's, so no position earns it. The row marker and the legend both read from here.
export const LEAGUE_ZONES: Record<League, Zone[]> = {
  premier_league: [zone("UCL", 1, 4), zone("UEL", 5), zone("Rel.", 18, 20)],
  la_liga: [
    zone("UCL", 1, 4),
    zone("UEL", 5),
    zone("UECL", 6),
    zone("Rel.", 18, 20),
  ],
  bundesliga: [
    zone("UCL", 1, 4),
    zone("UEL", 5),
    zone("UECL", 6),
    zone("Rel. play-off", 16),
    zone("Rel.", 17, 18),
  ],
  serie_a: [
    zone("UCL", 1, 4),
    zone("UEL", 5),
    zone("UECL", 6),
    zone("Rel.", 18, 20),
  ],
  ligue_1: [
    zone("UCL", 1, 3),
    zone("UCL qualifying", 4),
    zone("UEL", 5),
    zone("UECL", 6),
    zone("Rel. play-off", 16),
    zone("Rel.", 17, 18),
  ],
  champions_league: [
    zone("Last 16", 1, 8),
    zone("Play-offs", 9, 24),
    zone("Eliminated", 25, 36),
  ],
};

export function zoneAt(zones: Zone[], position: number): Zone | undefined {
  return zones.find((z) => position >= z.from && position <= z.to);
}
