export interface Fixture {
  id: number;
  matchday: number;
  stage?: string;
  date: string;
  status: string;
  home_team: string;
  home_team_id: number;
  home_team_crest?: string | null;
  away_team: string;
  away_team_id: number;
  away_team_crest?: string | null;
  home_score: number | null;
  away_score: number | null;
  home_penalties?: number | null;
  away_penalties?: number | null;
}

export interface Standing {
  position: number;
  team: string;
  team_id: number;
  team_crest?: string | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals_for: number;
  goals_against: number;
  goal_difference: number;
  points: number;
  form: string | null;
}

export interface Article {
  title: string;
  description: string;
  link: string;
  published: string;
  source: string;
}

export type League =
  | "premier_league"
  | "la_liga"
  | "bundesliga"
  | "serie_a"
  | "ligue_1"
  | "champions_league";

export const LEAGUES: { id: League; name: string }[] = [
  { id: "premier_league", name: "Premier League" },
  { id: "la_liga", name: "La Liga" },
  { id: "bundesliga", name: "Bundesliga" },
  { id: "serie_a", name: "Serie A" },
  { id: "ligue_1", name: "Ligue 1" },
  { id: "champions_league", name: "UCL" },
];
