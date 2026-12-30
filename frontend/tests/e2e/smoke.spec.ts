import { Page, expect, test } from "@playwright/test";

// Mirrors the FIFA World Cup 2026 knockout bracket (16 R32 ties → final, 31 picks)
// with group-placement seed placeholders, matching backend/src/bracket.py.
const bracketConfig = {
  tournament_slug: "wc-2026",
  tournament_name: "FIFA World Cup 2026",
  lock_at: "2099-03-01T18:00:00+00:00",
  is_locked: false,
  required_picks: 31,
  matches: {
    r32_1: { home: "2A", away: "2B", id: "r32_1" },
    r32_2: { home: "1E", away: "3rd-1", id: "r32_2" },
    r32_3: { home: "1F", away: "2C", id: "r32_3" },
    r32_4: { home: "1C", away: "2F", id: "r32_4" },
    r32_5: { home: "1I", away: "3rd-2", id: "r32_5" },
    r32_6: { home: "2E", away: "2I", id: "r32_6" },
    r32_7: { home: "1A", away: "3rd-3", id: "r32_7" },
    r32_8: { home: "1L", away: "3rd-4", id: "r32_8" },
    r32_9: { home: "1D", away: "3rd-5", id: "r32_9" },
    r32_10: { home: "1G", away: "3rd-6", id: "r32_10" },
    r32_11: { home: "2K", away: "2L", id: "r32_11" },
    r32_12: { home: "1H", away: "2J", id: "r32_12" },
    r32_13: { home: "1B", away: "3rd-7", id: "r32_13" },
    r32_14: { home: "1J", away: "2H", id: "r32_14" },
    r32_15: { home: "1K", away: "3rd-8", id: "r32_15" },
    r32_16: { home: "2D", away: "2G", id: "r32_16" },
  },
  flow: {
    r16_1: ["r32_1", "r32_2"],
    r16_2: ["r32_3", "r32_4"],
    r16_3: ["r32_5", "r32_6"],
    r16_4: ["r32_7", "r32_8"],
    r16_5: ["r32_9", "r32_10"],
    r16_6: ["r32_11", "r32_12"],
    r16_7: ["r32_13", "r32_14"],
    r16_8: ["r32_15", "r32_16"],
    qf_1: ["r16_1", "r16_2"],
    qf_2: ["r16_3", "r16_4"],
    qf_3: ["r16_5", "r16_6"],
    qf_4: ["r16_7", "r16_8"],
    sf_1: ["qf_1", "qf_2"],
    sf_2: ["qf_3", "qf_4"],
    final: ["sf_1", "sf_2"],
  },
  // Every slot here is still an unresolved placeholder seed, so no team has
  // metadata yet. Resolved teams gain a { tla, crest } entry keyed by name once
  // their group finishes (see backend/src/bracket.py TEAM_META).
  team_meta: {} as Record<string, { tla: string; crest: string }>,
  match_order: [
    "r32_1",
    "r32_2",
    "r32_3",
    "r32_4",
    "r32_5",
    "r32_6",
    "r32_7",
    "r32_8",
    "r32_9",
    "r32_10",
    "r32_11",
    "r32_12",
    "r32_13",
    "r32_14",
    "r32_15",
    "r32_16",
    "r16_1",
    "r16_2",
    "r16_3",
    "r16_4",
    "r16_5",
    "r16_6",
    "r16_7",
    "r16_8",
    "qf_1",
    "qf_2",
    "qf_3",
    "qf_4",
    "sf_1",
    "sf_2",
    "final",
  ],
};

const leaderboardPayload = {
  tournament_slug: "wc-2026",
  participants: {
    total_entries: 1,
    submitted_entries: 0,
  },
  champion_pick_distribution: [],
  scoring: {
    results_recorded: 0,
    results_scorable: 0,
    available_points: 0,
    rounds_open: { r32: false, r16: false, qf: false, sf: false, final: false },
    scored_entries: 0,
  },
  leaderboard: [],
};

const standingsPayload = {
  league: "premier_league",
  competition: "Premier League",
  standings: [
    {
      position: 1,
      team: "Arsenal",
      team_id: 57,
      team_crest: null,
      played: 30,
      won: 22,
      drawn: 5,
      lost: 3,
      goals_for: 67,
      goals_against: 24,
      goal_difference: 43,
      points: 71,
      form: "WWWDW",
    },
  ],
  recent_fixtures: [],
  upcoming_fixtures: [],
  scorers: [],
  news: [],
  stale: false,
};

const newsPayload = {
  articles: [
    {
      title: "Title race intensifies",
      description: "A mocked article for smoke testing.",
      link: "https://example.com/news/title-race",
      published: "2026-04-08T12:00:00Z",
      source: "bbc",
    },
  ],
  count: 1,
};

const transfersPayload = {
  articles: [
    {
      title: "Summer transfer rumor",
      description: "A mocked transfer article for smoke testing.",
      link: "https://example.com/news/transfer-rumor",
      published: "2026-04-08T12:00:00Z",
      source: "guardian",
    },
  ],
  count: 1,
};

async function mockCoreRoutes(page: Page) {
  let currentEntry = {
    entry_id: "entry-1",
    status: "draft",
    submitted_at: null as string | null,
    participant: {
      name: "",
      email: "guest@guest.matchdayhuddle.local",
      location: "",
      timezone: "America/Denver",
    },
    tournament_slug: "wc-2026",
    is_locked: false,
    picks: {} as Record<string, string>,
    required_picks: 31,
  };

  await page.route("**/api/bracket/config**", async (route) => {
    await route.fulfill({ json: bracketConfig });
  });

  await page.route("**/api/bracket/leaderboard**", async (route) => {
    await route.fulfill({ json: leaderboardPayload });
  });

  await page.route("**/api/bracket/me?**", async (route) => {
    await route.fulfill({
      status: 404,
      json: { detail: "Bracket session not found." },
    });
  });

  await page.route("**/api/bracket/entry", async (route) => {
    const body = route.request().postDataJSON() as Record<
      string,
      string | undefined
    >;
    currentEntry = {
      ...currentEntry,
      participant: {
        ...currentEntry.participant,
        name: body.name || "",
        email: body.email || currentEntry.participant.email,
        location: body.location || "",
        timezone: body.timezone || "America/Denver",
      },
    };
    await route.fulfill({ json: currentEntry });
  });

  await page.route("**/api/bracket/me/profile", async (route) => {
    const body = route.request().postDataJSON() as Record<
      string,
      string | undefined
    >;
    currentEntry = {
      ...currentEntry,
      participant: {
        ...currentEntry.participant,
        name: body.name || currentEntry.participant.name,
        location: body.location ?? currentEntry.participant.location,
        timezone: body.timezone || currentEntry.participant.timezone,
      },
    };
    await route.fulfill({ json: currentEntry });
  });

  await page.route("**/api/bracket/me/picks", async (route) => {
    const body = route.request().postDataJSON() as {
      picks: Record<string, string>;
    };
    currentEntry = { ...currentEntry, picks: body.picks || {} };
    await route.fulfill({
      json: {
        entry_id: currentEntry.entry_id,
        picks: currentEntry.picks,
        completed_picks: Object.keys(currentEntry.picks).length,
        required_picks: 31,
      },
    });
  });

  await page.route("**/api/bracket/me/submit", async (route) => {
    currentEntry = {
      ...currentEntry,
      status: "submitted",
      submitted_at: "2026-04-08T12:00:00Z",
      is_locked: true,
    };
    await route.fulfill({
      json: {
        entry_id: currentEntry.entry_id,
        status: "submitted",
        submitted_at: currentEntry.submitted_at,
      },
    });
  });

  await page.route("**/api/bracket/session", async (route) => {
    await route.fulfill({ status: 204, body: "" });
  });

  await page.route("**/api/dashboard?**", async (route) => {
    await route.fulfill({ json: standingsPayload });
  });

  await page.route("**/api/news?**", async (route) => {
    await route.fulfill({ json: newsPayload });
  });

  await page.route("**/api/transfers?**", async (route) => {
    await route.fulfill({ json: transfersPayload });
  });
}

test.describe("route smoke coverage", () => {
  test.beforeEach(async ({ page }) => {
    await mockCoreRoutes(page);
  });

  test("critical routes render without redirect regressions", async ({
    page,
  }) => {
    // /standings has no generic view — it redirects to the default league.
    // `waitUntil: "commit"` resolves before the redirect, which would otherwise
    // abort a default (load-waiting) goto.
    await page.goto("/standings", { waitUntil: "commit" });
    await page.waitForURL(/\/standings\/premier_league$/);
    await expect(
      page.getByRole("link", { name: "Premier League" }),
    ).toBeVisible();

    await page.goto("/news");
    await expect(page).toHaveURL(/\/news$/);
    await expect(
      page.getByRole("heading", { name: "Football News" }),
    ).toBeVisible();

    // A finished tournament belongs in the footer, not the menu.
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "World Cup" }),
    ).toHaveCount(0);
    await page
      .getByRole("contentinfo")
      .getByRole("link", { name: "World Cup" })
      .click();
    await expect(page).toHaveURL(/\/worldcup$/);
    await expect(
      page.getByRole("heading", { name: "FIFA World Cup" }),
    ).toBeVisible();

    await page.goto("/fpl");
    await expect(page).toHaveURL(/\/fpl$/);
    await expect(
      page.getByRole("heading", { name: "Fantasy Premier League" }),
    ).toBeVisible();
  });

  test("bracket create, autosave, and submit flow works", async ({ page }) => {
    // /bracket redirects to /worldcup#bracket — commit-wait avoids the goto abort.
    await page.goto("/bracket", { waitUntil: "commit" });
    await page.waitForURL(/\/worldcup/);

    await expect(
      page.getByRole("heading", { name: "FIFA World Cup 2026" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Start Bracket" }).click();

    await expect(
      page.getByText("Entry created. Start picking your winners."),
    ).toBeVisible();

    // Advance the home (top) team of every tie, round by round, so each winner
    // feeds the next. Slot-based testids keep this stable whether a slot still
    // shows a seed code ("1I") or a resolved nation ("South Africa"). The board
    // renders a desktop tree and a mobile round view simultaneously (CSS picks
    // one), so each testid exists twice — target the visible one.
    const advanceHome = async (matchId: string) => {
      await page
        .getByTestId(`pick-${matchId}-home`)
        .filter({ visible: true })
        .click();
    };
    // R32
    for (let i = 1; i <= 16; i++) {
      await advanceHome(`r32_${i}`);
    }
    // R16
    for (let i = 1; i <= 8; i++) {
      await advanceHome(`r16_${i}`);
    }
    // QF
    for (let i = 1; i <= 4; i++) {
      await advanceHome(`qf_${i}`);
    }
    // SF
    await advanceHome("sf_1");
    await advanceHome("sf_2");
    // Final
    await advanceHome("final");

    await expect(page.getByText("31/31 picks")).toBeVisible();
    await page.getByPlaceholder("Nickname").fill("Smoke Tester");
    await page.getByRole("button", { name: "Submit Picks" }).click();

    await expect(
      page.getByText("Bracket submitted successfully. Picks are now locked."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Submitted" })).toBeVisible();
  });
});
