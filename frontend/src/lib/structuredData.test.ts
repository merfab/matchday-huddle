import { expect, it } from "vitest";

import { clubBreadcrumbs } from "./structuredData";

it("leads from a club back to its domestic league, if it has one", () => {
  const match = (competition: string) => ({
    id: 1,
    date: "2027-01-02T15:00:00Z",
    status: "TIMED",
    homeTeam: { id: 61, name: "Chelsea FC" },
    awayTeam: { id: 57, name: "Arsenal FC" },
    score: { fullTime: { home: null, away: null } },
    competition: { name: competition },
  });
  const european = match("UEFA Champions League");
  expect(
    clubBreadcrumbs("Chelsea FC", [european, match("Premier League")]),
  ).toEqual({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Premier League",
        item: expect.stringMatching(/^http.*\/standings\/premier_league$/),
      },
      { "@type": "ListItem", position: 2, name: "Chelsea" },
    ],
  });
  expect(clubBreadcrumbs("Club Brugge KV", [european])).toBeUndefined();
});
