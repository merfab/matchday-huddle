// Answers the server's own requests, which page.route can't intercept. Id 7 exists, id 8
// doesn't, player 6 is slow, and the rest fail, so the browser loads them through each test's mocks.
import { createServer } from "node:http";
import { setTimeout } from "node:timers/promises";

const club = { id: 7, name: "Server Town" };
const ANSWERS = {
  "/api/team/7": {
    ...club,
    crest: null,
    venue: "Mock Park",
    founded: 1900,
    coach: null,
    squad: [
      {
        id: 7,
        name: "Sam Server",
        position: "Goalkeeper",
        nationality: "Spain",
        shirtNumber: 1,
      },
      {
        id: 6,
        name: "Slow Steve",
        position: "Goalkeeper",
        nationality: "Spain",
        shirtNumber: 2,
      },
      // A full squad: React only hides content behind an outline on larger pages.
      ...Array.from({ length: 40 }, (_, i) => ({
        id: 100 + i,
        name: `Squad Player ${i}`,
        position: "Midfield",
        nationality: "Spain",
        shirtNumber: null,
      })),
    ],
  },
  "/api/team/7/matches?limit=10": {
    matches: [],
    upcoming: [
      {
        id: 70,
        date: "2027-01-02T02:00:00Z",
        status: "TIMED",
        homeTeam: club,
        awayTeam: { id: 57, name: "Arsenal FC" },
        score: { fullTime: { home: null, away: null } },
        competition: { name: "Premier League" },
      },
    ],
    stale: false,
  },
  "/api/player/7": {
    id: 7,
    name: "Sam Server",
    dateOfBirth: "2000-01-01",
    nationality: "Spain",
    position: "Goalkeeper",
    shirtNumber: 1,
    currentTeam: club,
    seasonStats: [
      {
        competition: "Premier League",
        team: club.name,
        team_id: club.id,
        goals: 5,
        assists: 2,
        played_matches: 9,
      },
    ],
  },
};

ANSWERS["/api/player/6"] = {
  ...ANSWERS["/api/player/7"],
  id: 6,
  name: "Slow Steve",
};

createServer(async (req, res) => {
  if (req.url === "/api/player/6") {
    await setTimeout(1500);
  }
  const answer = ANSWERS[req.url];
  const isMissing = /^\/api\/(team|player)\/8\b/.test(req.url);
  res.writeHead(answer ? 200 : isMissing ? 404 : 503, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(answer ?? {}));
}).listen(process.env.PORT);
