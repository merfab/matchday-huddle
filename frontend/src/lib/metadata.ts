import type { Metadata } from "next";

import { LEAGUES } from "../types";
import { playerClub, positionLabel } from "./people";
import { getDisplayName } from "./teamNames";

const FULL_LEAGUE_NAMES: Record<string, string> = { UCL: "Champions League" };

export function leagueName(id: string): string | undefined {
  const short = LEAGUES.find((l) => l.id === id)?.name;
  return short && (FULL_LEAGUE_NAMES[short] ?? short);
}

export function leagueMetadata(id: string): Metadata {
  const name = leagueName(id);
  if (!name) {
    return {};
  }
  return {
    title: `${name} table, fixtures and top scorers`,
    description: `Live ${name} standings, results, upcoming fixtures, top scorers and news.`,
  };
}

export function clubMetadata(team: {
  name: string;
  venue: string | null;
}): Metadata {
  const name = getDisplayName(team.name);
  return {
    title: name,
    description: `${name}: league position, form, next match, squad and fixtures${team.venue ? ` at ${team.venue}` : ""}.`,
  };
}

export function playerMetadata(
  player: Parameters<typeof playerClub>[0] & { name: string; position: string },
): Metadata {
  const club = playerClub(player);
  const role = [
    positionLabel(player.position),
    club && getDisplayName(club.name),
  ]
    .filter(Boolean)
    .join(" at ");
  return {
    title: player.name,
    description: `${player.name}${role ? `, ${role}` : ""}: profile and this season's goals and appearances.`,
  };
}
