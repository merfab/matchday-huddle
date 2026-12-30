import { Page, expect, test } from "@playwright/test";

// Every API call is mocked so these run without a backend. Regressions they guard
// were all found in review: focus handling, the stale live poll, shootout scores,
// a failed league fetch reading as "no news", and FPL link parsing.

const arsenal = { id: 57, name: "Arsenal FC" };
const chelsea = { id: 61, name: "Chelsea FC" };

function clubMatch(
  id: number,
  date: string,
  status: string,
  home = 1,
  away = 0,
) {
  return {
    id,
    date,
    status,
    homeTeam: arsenal,
    awayTeam: chelsea,
    score: {
      fullTime:
        status === "FINISHED" ? { home, away } : { home: null, away: null },
    },
    competition: { name: "Premier League" },
  };
}

function fixture(
  id: number,
  status: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    matchday: 5,
    date: "2026-09-20T15:00:00Z",
    status,
    home_team: arsenal.name,
    home_team_id: arsenal.id,
    away_team: chelsea.name,
    away_team_id: chelsea.id,
    home_score: status === "FINISHED" ? 1 : null,
    away_score: status === "FINISHED" ? 1 : null,
    ...extra,
  };
}

const dashboard = {
  league: "premier_league",
  competition: "Premier League",
  standings: [
    {
      position: 1,
      team: arsenal.name,
      team_id: arsenal.id,
      team_crest: null,
      played: 5,
      won: 4,
      drawn: 0,
      lost: 1,
      goals_for: 8,
      goals_against: 4,
      goal_difference: 4,
      points: 12,
      form: null,
    },
  ],
  live_fixtures: [],
  recent_fixtures: [
    fixture(101, "FINISHED", { home_penalties: 3, away_penalties: 4 }),
  ],
  upcoming_fixtures: [fixture(102, "TIMED")],
  scorers: [],
  news: [],
  stale: false,
};

function matchDetail(status: string) {
  const isFinished = status === "FINISHED";
  return {
    id: 101,
    status,
    minute: status === "IN_PLAY" ? 67 : null,
    utc_date: "2026-09-20T15:00:00Z",
    competition: "Premier League",
    matchday: 5,
    stage: "REGULAR_SEASON",
    referee: "Ref Name",
    home_team: { ...arsenal, crest: null, position: 1, points: 12, recent: [] },
    away_team: { ...chelsea, crest: null, position: 4, points: 9, recent: [] },
    score: {
      full_time: { home: 1, away: 1 },
      half_time: { home: 0, away: 1 },
      penalties: isFinished ? { home: 3, away: 4 } : null,
      duration: isFinished ? "PENALTY_SHOOTOUT" : "REGULAR",
    },
    head_to_head: [],
  };
}

async function mockApi(page: Page) {
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({ json: dashboard }),
  );
  await page.route("**/api/events**", (r) => r.abort());
  await page.route(`**/api/team/${arsenal.id}`, (r) =>
    r.fulfill({
      json: {
        ...arsenal,
        crest: null,
        venue: "Emirates Stadium",
        founded: 1886,
        coach: null,
        squad: [
          {
            id: 1,
            name: "David Raya",
            position: "Goalkeeper",
            nationality: "Spain",
            shirtNumber: 1,
          },
        ],
      },
    }),
  );
  await page.route(`**/api/team/${arsenal.id}/matches**`, (r) =>
    r.fulfill({
      json: {
        matches: [clubMatch(90, "2026-09-12T15:00:00Z", "FINISHED", 2, 0)],
        upcoming: [clubMatch(102, "2026-10-10T15:00:00Z", "TIMED")],
      },
    }),
  );
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test("table row opens a modal club drawer and returns focus on Escape", async ({
  page,
}) => {
  await page.goto("/standings/premier_league");
  const row = page.getByRole("button", { name: /^1\s*Arsenal/ });
  await row.focus();
  await page.keyboard.press("Enter");

  const drawer = page.getByRole("dialog", { name: "Club details" });
  await expect(drawer.getByRole("heading", { name: "Arsenal" })).toBeVisible();
  await expect(drawer.getByText("1st")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(row).toBeFocused();
});

test("drawer keeps its content while sliding out; opening another mid-slide keeps it open", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/standings/premier_league");
  await page.getByRole("button", { name: /^1\s*Arsenal/ }).click();
  const club = page.getByRole("dialog", { name: "Club details" });
  await expect(club.getByRole("heading", { name: "Arsenal" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(club.getByRole("heading", { name: "Arsenal" })).toBeVisible();
  // The CSS slide runs in real time while the close timer is frozen, so click by event.
  await club.getByRole("button", { name: /David Raya/ }).dispatchEvent("click");
  await page.clock.runFor(1_000);
  await expect(
    page.getByRole("dialog", { name: "Player details" }),
  ).toBeVisible();
});

test("a rate-limited table counts down, then retries on its own", async ({
  page,
}) => {
  let isLimited = true;
  let calls = 0;
  await page.route("**/api/dashboard?**", (r) => {
    calls += 1;
    return isLimited
      ? r.fulfill({
          status: 429,
          json: {
            detail: "Football API rate limit reached. Please retry shortly.",
          },
        })
      : r.fulfill({ json: dashboard });
  });
  await page.clock.install();
  await page.goto("/standings/premier_league");

  await expect(page.getByText("Retrying in 15s…").first()).toBeVisible();
  const initialCalls = calls;
  isLimited = false;
  // One timer per tick, each scheduled after a render, so step a second at a time.
  for (let s = 14; s >= 1; s--) {
    await page.clock.runFor(1_000);
    await expect(page.getByText(`Retrying in ${s}s…`).first()).toBeVisible();
  }
  expect(calls).toBe(initialCalls);
  await page.clock.runFor(1_000);
  await expect(
    page.getByRole("button", { name: /^1\s*Arsenal/ }),
  ).toBeVisible();
  await expect(page.getByText(/Retrying in/)).toHaveCount(0);
  expect(calls).toBe(initialCalls + 1);
});

test("after switching league, returning to the tab only refreshes the new league", async ({
  page,
}) => {
  const leagues: string[] = [];
  await page.route("**/api/dashboard?**", (r) => {
    leagues.push(new URL(r.request().url()).searchParams.get("league") ?? "");
    return r.fulfill({ json: dashboard });
  });
  await page.goto("/standings/premier_league");
  await expect(
    page.getByRole("button", { name: /^1\s*Arsenal/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "La Liga" }).click();
  await page.waitForURL(/la_liga/);
  await expect(
    page.getByRole("button", { name: /^1\s*Arsenal/ }),
  ).toBeVisible();

  leagues.length = 0;
  // Polling starts once the aborted event stream errors, so keep nudging until it's listening.
  await expect
    .poll(async () => {
      await page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
      return leagues.length;
    })
    .toBeGreaterThan(0);
  expect(new Set(leagues)).toEqual(new Set(["la_liga"]));
});

test("page scrolls again after a double Escape or leaving with a drawer open", async ({
  page,
}) => {
  const overflow = () => page.evaluate(() => document.body.style.overflow);
  await page.goto("/news");
  await page.getByRole("link", { name: "Premier League" }).click();
  await page.waitForURL(/premier_league/);
  const row = page.getByRole("button", { name: /^1\s*Arsenal/ });

  await row.click();
  await expect(
    page.getByRole("dialog", { name: "Club details" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Club details" })).toBeHidden();
  await expect.poll(overflow).toBe("");

  await row.click();
  await expect(
    page.getByRole("dialog", { name: "Club details" }),
  ).toBeVisible();
  await page.goBack();
  await page.waitForURL(/\/news$/);
  await expect.poll(overflow).toBe("");
});

test("finished shootout shows goals in play and the penalty score", async ({
  page,
}) => {
  await page.route("**/api/match/101", (r) =>
    r.fulfill({ json: matchDetail("FINISHED") }),
  );
  await page.goto("/standings/premier_league");
  await expect(page.getByText("3–4 pens")).toBeVisible();

  await page
    .getByRole("button", { name: /Arsenal.*Chelsea/ })
    .first()
    .click();
  const drawer = page.getByRole("dialog", { name: "Match details" });
  await expect(drawer.getByText("Pens", { exact: true })).toBeVisible();
  await expect(drawer.getByText("1–1")).toBeVisible();
  await expect(drawer.getByText("HT 0–1 · Pens 3–4")).toBeVisible();
});

test("live match refreshes until it finishes, then stops", async ({ page }) => {
  await page.clock.install();
  // Counted from when the drawer is open, so dev StrictMode's extra fetch doesn't
  // shift the sequence: one more live refresh, then full time.
  let calls = 0;
  let liveUntil = Infinity;
  await page.route("**/api/match/101", (r) => {
    calls += 1;
    return r.fulfill({
      json: matchDetail(calls <= liveUntil ? "IN_PLAY" : "FINISHED"),
    });
  });
  await page.goto("/standings/premier_league");
  await page
    .getByRole("button", { name: /Arsenal.*Chelsea/ })
    .first()
    .click();
  const drawer = page.getByRole("dialog", { name: "Match details" });
  await expect(drawer.getByText("67'")).toBeVisible();
  const afterOpen = calls;
  liveUntil = afterOpen + 1;

  await page.clock.runFor(20_000);
  await expect.poll(() => calls).toBe(afterOpen + 1);
  await expect(drawer.getByText("67'")).toBeVisible();

  await page.clock.runFor(20_000);
  await expect(drawer.getByText("Pens", { exact: true })).toBeVisible();

  const afterFinish = calls;
  await page.clock.runFor(60_000);
  expect(calls).toBe(afterFinish);
});

test("search finds a team, opens it on Enter and restores focus on Escape", async ({
  page,
}) => {
  await page.route("**/api/search?**", (r) =>
    r.fulfill({
      json: {
        teams: [{ ...arsenal, crest: null, competition: "Premier League" }],
        players: [],
      },
    }),
  );
  await page.goto("/news");
  const button = page.getByRole("button", { name: "Search teams and players" });

  await button.click();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();

  await button.click();
  await page.keyboard.type("arsenal");
  await expect(page.getByRole("link", { name: /Arsenal/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/club\/57$/);
});

test("a failed news load offers a retry instead of a dead end", async ({
  page,
}) => {
  let isDown = true;
  const story = {
    title: "Fresh story",
    description: "",
    link: "https://example.com/fresh",
    published: "2026-09-20T15:00:00Z",
    source: "bbc",
  };
  await page.route("**/api/news?**", (r) =>
    isDown
      ? r.fulfill({ status: 503, body: "" })
      : r.fulfill({ json: { articles: [story], count: 1 } }),
  );
  await page.route("**/api/transfers?**", (r) =>
    isDown
      ? r.fulfill({ status: 503, body: "" })
      : r.fulfill({ json: { articles: [], count: 0 } }),
  );
  await page.goto("/news");

  await expect(page.getByText("Couldn't load the news.")).toBeVisible();
  isDown = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Fresh story").first()).toBeVisible();
});

test("a failed league news fetch offers a retry instead of 'no news'", async ({
  page,
}) => {
  let shouldFail = true;
  await page.route("**/api/news?**", (r) => {
    const isLeague = r.request().url().includes("competition=la_liga");
    if (isLeague && shouldFail) {
      return r.abort();
    }
    return r.fulfill({
      json: {
        articles: [
          {
            title: isLeague ? "La Liga story" : "Top story",
            description: "",
            link: "https://example.com/story",
            published: "2026-09-20T15:00:00Z",
            source: "bbc",
          },
        ],
        count: 1,
      },
    });
  });
  await page.route("**/api/transfers?**", (r) =>
    r.fulfill({ json: { articles: [], count: 0 } }),
  );
  await page.goto("/news");

  await page.getByRole("button", { name: /^La Liga/ }).click();
  await expect(page.getByText("Couldn't load this news.")).toBeVisible();
  shouldFail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("La Liga story")).toBeVisible();
});

test("News refreshes on return, and keeps its stories if that fails", async ({
  page,
}) => {
  let edition = "Morning";
  let isDown = false;
  let loads = 0;
  const article = (title: string) => ({
    title,
    description: "",
    link: "https://example.com/story",
    published: "2026-09-20T15:00:00Z",
    source: "bbc",
  });
  await page.route("**/api/news?**", (r) => {
    const params = new URL(r.request().url()).searchParams;
    if (!params.has("competition") && !params.has("search")) {
      loads += 1;
    }
    const topic = params.has("competition") ? "La Liga" : "top";
    return r.fulfill({
      json: {
        articles: isDown ? [] : [article(`${edition} ${topic} story`)],
        count: 1,
      },
    });
  });
  await page.route("**/api/transfers?**", (r) =>
    r.fulfill({ json: { articles: [], count: 0 } }),
  );
  await page.route("**/api/digests/latest", (r) =>
    r.fulfill({
      json: {
        date: "2026-09-20",
        brief_markdown: `- **${edition} brief.** Details.`,
      },
    }),
  );
  const expectEdition = async (name: string) => {
    for (const text of ["top story", "La Liga story", "brief"]) {
      await expect(page.getByText(`${name} ${text}`)).toBeVisible();
    }
  };
  const comeBackAfter = async (time: string) => {
    await page.clock.fastForward(time);
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
  };

  await page.clock.install({ time: new Date("2026-09-20T16:00:00Z") });
  await page.goto("/news");
  await page.getByRole("button", { name: /^La Liga/ }).click();
  await expectEdition("Morning");
  const loadsOnOpen = loads;

  edition = "Evening";
  await comeBackAfter("01:00");
  await expectEdition("Morning");

  await comeBackAfter("05:00");
  await expectEdition("Evening");
  expect(loads).toBe(loadsOnOpen + 1);

  isDown = true;
  edition = "Night";
  const loadsBeforeOutage = loads;
  await comeBackAfter("06:00");
  await expect(page.getByText("Night brief")).toBeVisible();
  expect(loads).toBeGreaterThan(loadsBeforeOutage);
  await expect(page.getByText("Evening top story")).toBeVisible();
  await expect(page.getByText("Evening La Liga story")).toBeVisible();

  // A failed refresh is tried again on the next return, without the wait.
  isDown = false;
  await comeBackAfter("00:01");
  await expectEdition("Night");
});

test("FPL accepts a pasted team link and shows the squad on a pitch", async ({
  page,
}) => {
  await page.route("**/api/fpl/manager/42", (r) =>
    r.fulfill({
      json: {
        id: 42,
        first_name: "Test",
        last_name: "Manager",
        team_name: "Test XI",
        overall_rank: 1000,
        overall_points: 300,
        gw_points: 55,
        gw_rank: 2000,
        current_gw: 5,
        gw_average: 48,
        gw_highest: 120,
        gw_history: [
          {
            event: 5,
            points: 55,
            total_points: 300,
            rank: 2000,
            overall_rank: 1000,
            transfers: 0,
            transfers_cost: 0,
            points_on_bench: 4,
          },
        ],
      },
    }),
  );
  await page.route("**/api/fpl/manager/42/squad", (r) =>
    r.fulfill({
      json: {
        gw: 5,
        active_chip: null,
        picks: Array.from({ length: 15 }, (_, i) => ({
          position: i + 1,
          is_captain: i === 10,
          is_vice_captain: i === 9,
          multiplier: i === 10 ? 2 : i < 11 ? 1 : 0,
          player_id: i + 1,
          player_name: `Player ${i + 1}`,
          team_short: "ARS",
          team_code: 3,
          news: null,
          position_type: "MID",
          position_type_id: i === 0 || i === 11 ? 1 : i < 5 ? 2 : i < 9 ? 3 : 4,
          gw_points: 2,
          total_points: 20,
          selected_by: "10.0",
          status: "a",
        })),
      },
    }),
  );
  await page.route("**/shirts/**", (r) => r.abort());
  await page.goto("/fpl");

  // Typing before hydration leaves React state empty, so retry until Load enables.
  const load = page.getByRole("button", { name: "Load" });
  await expect(async () => {
    await page
      .getByLabel("FPL manager ID or team link")
      .fill("https://fantasy.premierleague.com/entry/42/history");
    await expect(load).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await load.click();

  await expect(page.getByRole("heading", { name: "Test XI" })).toBeVisible();
  await expect(page.getByText("+7 vs avg 48")).toBeVisible();
  const pitch = page.locator("section", { hasText: "Gameweek 5 team" });
  await expect(pitch.getByText("C", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Player \d+$/)).toHaveCount(15);
});

test("a chat failure shows Statto's error instead of an empty reply", async ({
  page,
}) => {
  await page.route("**/chat/stream", (r) =>
    r.fulfill({
      contentType: "text/event-stream",
      body: `data: ${JSON.stringify({
        type: "error",
        message: "Statto is unavailable right now. Try again shortly.",
      })}\n\n`,
    }),
  );
  await page.goto("/news");
  await page.getByRole("button", { name: "Chat with Statto" }).click();
  await page.getByPlaceholder("Message…").fill("Who leads the league?");
  await page.keyboard.press("Enter");

  await expect(
    page
      .getByRole("dialog", { name: "Statto chat" })
      .getByText("Statto is unavailable right now. Try again shortly."),
  ).toBeVisible();
});

test("a chat failure after part of the answer keeps the text and says it failed", async ({
  page,
}) => {
  const frames = [
    { type: "delta", content: "Arsenal lead the" },
    {
      type: "error",
      message: "Statto is unavailable right now. Try again shortly.",
    },
  ];
  await page.route("**/chat/stream", (r) =>
    r.fulfill({
      contentType: "text/event-stream",
      body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""),
    }),
  );
  await page.goto("/news");
  await page.getByRole("button", { name: "Chat with Statto" }).click();
  await page.getByPlaceholder("Message…").fill("Who leads the league?");
  await page.keyboard.press("Enter");

  const chat = page.getByRole("dialog", { name: "Statto chat" });
  await expect(chat.getByText("Arsenal lead the")).toBeVisible();
  await expect(
    chat.getByText("Statto is unavailable right now. Try again shortly."),
  ).toBeVisible();

  // Sending moved focus off the input; Escape must still close the chat.
  await page.keyboard.press("Escape");
  await expect(chat).toHaveCount(0);
});

test("the phone chat keeps the keyboard inside; the desktop chat doesn't", async ({
  page,
}) => {
  const phone = { width: 390, height: 844 };
  const desktop = { width: 1440, height: 900 };
  await page.goto("/news");
  const button = page.getByRole("button", { name: "Chat with Statto" });
  const chat = page.getByRole("dialog", { name: "Statto chat" });
  const message = chat.getByPlaceholder("Message…");
  const newsLink = page.locator("nav").getByText("News", { exact: true });
  const canFocusPage = () =>
    newsLink.evaluate((el) => {
      const before = document.activeElement as HTMLElement;
      el.focus();
      const isFocused = document.activeElement === el;
      before.focus();
      return isFocused;
    });

  const isKeyboardInside = () =>
    page.evaluate(
      () =>
        // The browser's own controls come round between the last and first button.
        document.activeElement === document.body ||
        document.activeElement!.closest("dialog") !== null,
    );

  await page.setViewportSize(phone);
  await button.click();
  await expect(message).toBeFocused();
  expect(await canFocusPage()).toBe(false);
  await expect.poll(() => chat.boundingBox()).toEqual({ x: 0, y: 0, ...phone });
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    expect(await isKeyboardInside()).toBe(true);
  }

  // Turning a tablet switches between the two, without losing the chat.
  await message.fill("Half a question");
  await page.setViewportSize(desktop);
  await expect.poll(canFocusPage).toBe(true);
  await page.setViewportSize(phone);
  await expect.poll(canFocusPage).toBe(false);
  await page.setViewportSize(desktop);
  await expect.poll(canFocusPage).toBe(true);
  await expect(message).toHaveValue("Half a question");
  await expect(page.locator("main")).toBeVisible();
  await message.press("Escape");
  await expect(chat).toHaveCount(0);
  await expect(button).toBeFocused();
});

test.describe("on a touch screen", () => {
  test.use({
    viewport: { width: 320, height: 800 },
    hasTouch: true,
    isMobile: true,
  });

  test("text boxes are big enough that iPhones don't zoom in", async ({
    page,
  }) => {
    const expectBigText = async () => {
      const boxes = page.locator("input, select, textarea");
      await expect(boxes.first()).toBeVisible();
      for (const box of await boxes.all()) {
        await expect(box).toHaveCSS("font-size", "16px");
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    };

    await page.goto("/worldcup");
    await expectBigText();
    await page.goto("/fpl");
    await expectBigText();
    await page.goto("/standings/premier_league");
    await page
      .getByRole("button", { name: "Search teams", exact: true })
      .click();
    await expectBigText();
    await page.getByRole("button", { name: "Chat with Statto" }).click();
    const message = page.getByPlaceholder("Message…");
    await expect(message).toBeFocused();
    await expect(message).toHaveCSS("font-size", "16px");
    await expect(page.getByRole("button", { name: "Send" })).toBeInViewport({
      ratio: 1,
    });

    // An iPhone's see-through keyboard would show the page behind the chat.
    await expect(page.locator("main")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("main")).toBeVisible();
  });
});

const team57 = `**/api/team/${arsenal.id}`;
const limited = {
  status: 429,
  json: { detail: "Football API rate limit reached. Please retry shortly." },
};

test("a club page that failed to load recovers with Try again", async ({
  page,
}) => {
  let isLimited = true;
  await page.route(team57, (r) =>
    isLimited ? r.fulfill(limited) : r.fallback(),
  );
  await page.goto(`/club/${arsenal.id}`);
  await expect(page.getByText("Couldn't load this club.")).toBeVisible();
  await expect(page).toHaveTitle("Club | Matchday Huddle");

  isLimited = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Arsenal" })).toBeVisible();
  await expect(page.getByText("David Raya")).toBeVisible();
});

test("a club page keeps its squad when only the matches fail", async ({
  page,
}) => {
  let isLimited = true;
  await page.route(`${team57}/matches**`, (r) =>
    isLimited ? r.fulfill(limited) : r.fallback(),
  );
  await page.goto(`/club/${arsenal.id}`);
  await expect(page.getByText("David Raya")).toBeVisible();
  await expect(
    page.getByText("Couldn't load this club's matches."),
  ).toBeVisible();
  await page.getByRole("button", { name: "matches", exact: true }).click();
  await expect(page.getByText("No matches this season")).toHaveCount(0);

  isLimited = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("2–0")).toBeVisible();
});

test("a missing club or player says so, without a retry", async ({ page }) => {
  await page.route("**/api/team/9*/**", (r) => r.fulfill({ status: 404 }));
  await page.route("**/api/team/9", (r) => r.fulfill({ status: 404 }));
  await page.route("**/api/player/9", (r) => r.fulfill({ status: 404 }));
  for (const [path, title] of [
    ["/club/9", "Team not found"],
    ["/player/9", "Player not found"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(
      0,
    );
  }
});

test("club and player pages arrive with their content", async ({ request }) => {
  for (const [path, title, texts] of [
    ["/club/7", "Server Town", ["Mock Park", "Sam Server"]],
    ["/player/7", "Sam Server", ["Goalkeeper", "Server Town"]],
  ] as const) {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<title>${title} | Matchday Huddle</title>`);
    expect(html).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
    expect(html, "content must not wait in a hidden block").not.toContain(
      '<div hidden id="S:',
    );
    for (const text of texts) {
      expect(html).toContain(text);
    }
  }
});

test("pages carry the site name, logo and club trail for search engines", async ({
  page,
  request,
}) => {
  const structuredData = async (path: string) => {
    await page.goto(path);
    const blocks = await page
      .locator('script[type="application/ld+json"]')
      .allTextContents();
    return blocks.map((block) => JSON.parse(block));
  };

  const [site, trail] = await structuredData("/club/7");
  expect(
    site["@graph"].map(
      (item: { "@type": string; name: string; url: string }) => [
        item["@type"],
        item.name,
        new URL(item.url).pathname,
      ],
    ),
  ).toEqual([
    ["WebSite", "Matchday Huddle", "/"],
    ["Organization", "Matchday Huddle", "/"],
  ]);
  const logo = new URL(site["@graph"][1].logo).pathname;
  expect((await request.get(logo)).headers()["content-type"]).toBe("image/png");
  expect(
    trail.itemListElement.map((item: { name: string }) => item.name),
  ).toEqual(["Premier League", "Server Town"]);

  // "/" is what Google reads for the site name, and it redirects.
  expect(await structuredData("/")).toEqual([site]);
});

test("a made-up club or player is a real 404, a failed one isn't", async ({
  request,
}) => {
  for (const path of ["/club/8", "/player/8", "/club/abc", "/player/-1"]) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  expect((await request.get("/club/57")).status()).toBe(500);
});

test("a club page refreshes in the browser and keeps its content if that fails", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const playerRequests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/player/")) {
      playerRequests.push(r.url());
    }
  });
  await page.route("**/api/team/7", (r) =>
    r.fulfill({
      json: { id: 7, name: "Fresher Town", venue: "New Park", squad: [] },
    }),
  );
  await page.goto("/club/7");
  await expect(
    page.getByRole("heading", { name: "Fresher Town" }),
  ).toBeVisible();

  await page.unroute("**/api/team/7");
  await page.route("**/api/team/7**", (r) => r.fulfill(limited));
  const failed = page.waitForResponse("**/api/team/7");
  await page.goto("/club/7");
  await failed;
  await expect(
    page.getByRole("heading", { name: "Server Town" }),
  ).toBeVisible();
  await expect(page.getByText("vs Arsenal")).toBeVisible();
  await expect(page.getByText(/Live updates are delayed/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
  expect(playerRequests, "squad links must not preload").toEqual([]);
});

test("a player page keeps its stats when a refresh comes back incomplete", async ({
  page,
}) => {
  await page.route("**/api/player/7", (r) =>
    r.fulfill({
      json: { name: "Sam Server", seasonStats: [], isPartial: true },
    }),
  );
  await page.goto("/player/7");
  await expect(page.getByText(/Live updates are delayed/)).toBeVisible();
  await expect(page.getByText("This season")).toBeVisible();
});

test("a link to a slow page reacts at once", async ({ page }) => {
  await page.goto("/club/7");
  const link = page.getByRole("link", { name: /Slow Steve/ });
  await link.click();
  await expect(link.locator(".opacity-100")).toBeVisible({ timeout: 1000 });
  await expect(page.getByRole("heading", { name: "Slow Steve" })).toBeVisible();
});

test("search opens a result by click and by Enter", async ({ page }) => {
  await page.route("**/api/search?**", (r) =>
    r.fulfill({
      json: {
        teams: [],
        players: [
          { id: 7, name: "Sam Server", team: "Arsenal FC", team_id: 57 },
        ],
      },
    }),
  );
  for (const isEnter of [false, true]) {
    await page.goto("/worldcup");
    await page.getByRole("button", { name: /Search teams/ }).click();
    const input = page.getByRole("textbox", { name: /Search teams/ });
    await input.fill("sam");
    const result = page.getByRole("link", { name: /Sam Server/ });
    await expect(result).toBeVisible();
    await (isEnter ? input.press("Enter") : result.click());
    await expect(page).toHaveURL(/\/player\/7\?club=57/);
    await expect(
      page.getByRole("heading", { name: "Sam Server" }),
    ).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Search" })).toHaveCount(0);
  }
});

test("a player page trusts the club in the link", async ({ page }) => {
  await page.goto("/player/7?club=57&clubName=Arsenal%20FC");
  await expect(
    page.getByRole("link", { name: "← Back to Arsenal" }),
  ).toHaveAttribute("href", "/club/57");
});

test("club and player drawers recover with Try again", async ({ page }) => {
  let isLimited = true;
  const player = {
    id: 1,
    name: "David Raya",
    dateOfBirth: "1995-09-15",
    nationality: "Spain",
    position: "Goalkeeper",
    shirtNumber: 1,
    currentTeam: arsenal,
    seasonStats: [],
  };
  await page.route(team57, (r) =>
    isLimited ? r.fulfill(limited) : r.fallback(),
  );
  await page.route("**/api/player/1", (r) =>
    r.fulfill(isLimited ? limited : { json: player }),
  );
  await page.goto("/standings/premier_league");
  await page.getByRole("button", { name: /^1\s*Arsenal/ }).click();
  const club = page.getByRole("dialog", { name: "Club details" });
  await expect(club.getByText("Couldn't load this club.")).toBeVisible();
  isLimited = false;
  await club.getByRole("button", { name: "Try again" }).click();
  await expect(club.getByRole("heading", { name: "Arsenal" })).toBeVisible();

  isLimited = true;
  await club.getByRole("button", { name: /David Raya/ }).click();
  const drawer = page.getByRole("dialog", { name: "Player details" });
  await expect(drawer.getByText("Couldn't load this player.")).toBeVisible();
  isLimited = false;
  await drawer.getByRole("button", { name: "Try again" }).click();
  await expect(
    drawer.getByRole("heading", { name: "David Raya" }),
  ).toBeVisible();
});

test("a league page says when it is showing saved data", async ({ page }) => {
  let isStale = true;
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({ json: { ...dashboard, stale: isStale } }),
  );
  await page.goto("/standings/premier_league");
  const notice = page.getByText(/Live updates are delayed/);
  await expect(notice).toBeVisible();

  isStale = false;
  await page.reload();
  await expect(
    page.getByRole("button", { name: /^1\s*Arsenal/ }),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("a league page says when its table is missing", async ({ page }) => {
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({ json: { ...dashboard, standings: [] } }),
  );
  await page.goto("/standings/premier_league");
  await expect(
    page.getByText("The table isn't available right now."),
  ).toBeVisible();
});

test("club and player pages say when their numbers are saved ones", async ({
  page,
}) => {
  await page.route(`${team57}/matches**`, (r) =>
    r.fulfill({ json: { matches: [], upcoming: [], stale: true } }),
  );
  await page.route("**/api/player/1", (r) =>
    r.fulfill({
      json: {
        id: 1,
        name: "Bukayo Saka",
        dateOfBirth: "2001-09-05",
        nationality: "England",
        position: "Offence",
        shirtNumber: 7,
        currentTeam: arsenal,
        seasonStats: [
          {
            competition: "Premier League",
            team: arsenal.name,
            team_id: arsenal.id,
            goals: 5,
            assists: 2,
            played_matches: 9,
            stale: true,
          },
        ],
      },
    }),
  );
  for (const path of [`/club/${arsenal.id}`, "/player/1"]) {
    await page.goto(path);
    await expect(page.getByText(/Live updates are delayed/)).toBeVisible();
  }
});

test("a saved squad or profile gets one notice, on pages and in drawers", async ({
  page,
}) => {
  const squad = {
    ...arsenal,
    venue: "Emirates Stadium",
    founded: 1886,
    coach: "Mikel Arteta",
    squad: [],
    stale: true,
  };
  const stat = {
    competition: "Premier League",
    team: arsenal.name,
    team_id: arsenal.id,
    goals: 5,
    assists: 2,
    played_matches: 9,
  };
  let isStatStale = false;
  let isMatchesDown = false;
  await page.route(team57, (r) => r.fulfill({ json: squad }));
  await page.route(`${team57}/matches**`, (r) =>
    r.fulfill(
      isMatchesDown
        ? limited
        : { json: { matches: [], upcoming: [], stale: false } },
    ),
  );
  await page.route("**/api/player/*", (r) =>
    r.fulfill({
      json: {
        id: 1,
        name: "Bukayo Saka",
        dateOfBirth: "2001-09-05",
        nationality: "England",
        position: "Offence",
        shirtNumber: 7,
        currentTeam: arsenal,
        seasonStats: [{ ...stat, stale: isStatStale }],
        stale: true,
      },
    }),
  );
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({
      json: {
        ...dashboard,
        scorers: [{ ...stat, player_id: 1, player_name: "Bukayo Saka" }],
      },
    }),
  );
  const notice = page.getByText(/Live updates are delayed/);

  await page.goto("/player/1");
  await expect(notice).toHaveCount(1);
  isStatStale = true;
  await page.reload();
  await expect(notice).toHaveCount(1);

  await page.goto(`/club/${arsenal.id}`);
  await expect(notice).toHaveCount(1);
  isMatchesDown = true;
  await page.reload();
  await expect(
    page.getByText("Couldn't load this club's matches."),
  ).toBeVisible();
  await expect(notice).toHaveCount(1);

  const drawer = page.getByRole("dialog");
  for (const [name, heading, isDown] of [
    [/Bukayo Saka/, "Bukayo Saka", false],
    [/^1\s*Arsenal/, "Arsenal", false],
    [/^1\s*Arsenal/, "Arsenal", true],
  ] as const) {
    isMatchesDown = isDown;
    await page.goto("/standings/premier_league");
    await page.getByRole("button", { name }).first().click();
    await expect(drawer.getByRole("heading", { name: heading })).toBeVisible();
    await expect(drawer.getByText(/Live updates are delayed/)).toHaveCount(1);
  }
});

test("a page that crashes offers a retry that works", async ({ page }) => {
  let isBroken = true;
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({
      json: isBroken ? { ...dashboard, standings: "oops" } : dashboard,
    }),
  );
  await page.goto("/standings/premier_league");
  await expect(
    page.getByRole("heading", { name: "Something went wrong" }),
  ).toBeVisible();
  isBroken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("button", { name: /^1\s*Arsenal/ }),
  ).toBeVisible();
});

test("a league page tells search engines its title, heading and address", async ({
  page,
}) => {
  const title = "Champions League table, fixtures and top scorers";
  await page.goto("/standings/champions_league?ref=share");
  await expect(
    page.getByRole("heading", { level: 1, name: "Champions League" }),
  ).toBeAttached();
  await expect(page.getByText("Last 16", { exact: true })).toBeVisible();
  await expect(page).toHaveTitle(`${title} | Matchday Huddle`);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/standings\/champions_league$/,
  );
});

test("live scores rotate in the tab title, then give it back", async ({
  page,
}) => {
  let live = [fixture(103, "IN_PLAY", { date: "2026-09-21T15:00:00Z" })];
  await page.route("**/api/dashboard?**", (r) =>
    r.fulfill({ json: { ...dashboard, live_fixtures: live } }),
  );
  await page.goto("/standings/premier_league");
  await expect(page).toHaveTitle(/• Live$/);
  const rows = page.getByRole("main").getByRole("button", { name: /Chelsea/ });
  await expect(rows).toHaveText([/0–0Live/, /1 - 1/]);
  await expect(page.getByText(/^\w+, Sep \d+$/)).toHaveText([
    "Mon, Sep 21",
    "Sun, Sep 20",
  ]);
  const tabs = page.getByRole("group", { name: "Match lists" });
  await expect(tabs.getByRole("button")).toHaveText(["Results", "Upcoming"]);
  const refresh = () =>
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  live = [fixture(103, "PAUSED")];
  await refresh();
  await expect(page).toHaveTitle(/• HT$/);
  live = [];
  await refresh();
  await expect(page).toHaveTitle(/^Premier League table/);
});

test("robots.txt points to a sitemap of the main pages", async ({
  request,
}) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toMatch(/Sitemap: \S+\/sitemap\.xml/);
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/standings/premier_league</loc>");
});

test("the site can be added to a phone's home screen with its own icon", async ({
  page,
}) => {
  await page.goto("/news");
  await expect(
    page.locator('meta[name="apple-mobile-web-app-title"]'),
  ).toHaveAttribute("content", "Matchday");
  // Without both of these, an iPhone showed a white bar behind the clock.
  await expect(
    page.locator('meta[name="apple-mobile-web-app-capable"]'),
  ).toHaveAttribute("content", "yes");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    "rgb(5, 9, 16)",
  );
  const hrefOf = async (rel: string) =>
    (await page.locator(`link[rel="${rel}"]`).getAttribute("href"))!;
  const manifest = await (
    await page.request.get(await hrefOf("manifest"))
  ).json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons).toHaveLength(3);

  for (const [src, size] of [
    [await hrefOf("apple-touch-icon"), "180x180"],
    ...manifest.icons.map((icon: { src: string; sizes: string }) => [
      icon.src,
      icon.sizes,
    ]),
  ]) {
    const png = await (await page.request.get(src)).body();
    // A PNG stores its width and height at bytes 16 and 20.
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, src).toBe(size);
  }
});

test("the image resizer refuses anything but plain badge addresses", async ({
  request,
}) => {
  const badge = "https://crests.football-data.org/57.png";
  for (const [url, width] of [
    [`${badge}?x=1`, 32],
    [badge, 640],
    ["https://example.com/57.png", 32],
  ]) {
    const res = await request.get("/_next/image", {
      params: { url, w: width, q: 75 },
    });
    expect(res.status(), `${url} at ${width}`).toBe(400);
  }
});

test("each competition's table explains its own colours", async ({ page }) => {
  await page.goto("/standings/champions_league");
  for (const label of ["Last 16", "Play-offs", "Eliminated"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("Rel.", { exact: true })).toHaveCount(0);

  await page.goto("/standings/premier_league");
  for (const label of ["UCL", "UEL", "Rel."]) {
    await expect(
      page.getByRole("main").getByText(label, { exact: true }),
    ).toBeVisible();
  }
  await expect(page.getByText("UECL", { exact: true })).toHaveCount(0);
});

test("an unknown address gets a dark 404 page with a way home", async ({
  page,
}) => {
  for (const path of ["/no-such-page", "/standings/nope"]) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(404);
    await expect(page).toHaveTitle("Page not found | Matchday Huddle");
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Back to home/ }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      ),
    ).not.toBe("rgb(255, 255, 255)");
  }
});

test("the league menu only fades a side that has more to show", async ({
  page,
}) => {
  const strip = page.getByRole("navigation").locator(".overflow-x-auto");
  const fades = page.getByRole("navigation").locator(".pointer-events-none");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/standings/premier_league");
  await expect(fades).toHaveCount(1);
  await expect(fades).toHaveClass(/right-0/);

  await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(fades).toHaveCount(1);
  await expect(fades).toHaveClass(/left-0/);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(fades).toHaveCount(0);
});

test.describe("league page text and badges", () => {
  test.use({
    timezoneId: "Asia/Kolkata",
    viewport: { width: 320, height: 800 },
  });

  test("nothing is under 12px, times and records fit, and each badge is one file", async ({
    page,
  }) => {
    const crest = "https://crests.football-data.org/57.png";
    await page.route("**/_next/image**", (r) => r.abort());
    await page.route("**/api/dashboard?**", (r) =>
      r.fulfill({
        json: {
          ...dashboard,
          standings: [
            {
              ...dashboard.standings[0],
              team_crest: crest,
              won: 12,
              drawn: 10,
              lost: 16,
            },
          ],
          live_fixtures: [fixture(100, "IN_PLAY")],
          recent_fixtures: [
            fixture(101, "FINISHED", {
              home_team_crest: crest,
              home_penalties: 10,
              away_penalties: 9,
            }),
          ],
          upcoming_fixtures: [
            fixture(102, "TIMED"),
            fixture(103, "TIMED", { home_team: null, home_team_id: null }),
          ],
          scorers: [
            {
              player_id: 1,
              player_name: "Bukayo Saka",
              team: arsenal.name,
              goals: 9,
              assists: 4,
            },
          ],
          news: [
            {
              title: "A headline",
              link: "https://example.com/a",
              source: "bbc",
              published: "2026-09-20T15:00:00Z",
            },
          ],
        },
      }),
    );
    await page.goto("/standings/premier_league");
    await expect(page.getByText("Bukayo Saka")).toBeVisible();

    const sizes = await page
      .locator(`main img[src*="57.png"]`)
      .evaluateAll((imgs) => imgs.map((img) => img.getAttribute("srcset")));
    expect(sizes).toHaveLength(3);
    expect(new Set(sizes).size).toBe(1);

    for (const text of ["12-10-16", "10–9 pens"]) {
      const box = (await page.getByText(text).boundingBox())!;
      expect(box.height, `${text} is on one line`).toBeLessThan(20);
    }

    for (const [tab, text] of [
      ["Results", "0–0"],
      ["Upcoming", "TBD"],
    ]) {
      await page.getByRole("button", { name: tab }).click();
      await expect(page.getByText(text)).toBeVisible();
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("nav *, main *, footer *")]
          .filter(
            (el) =>
              el.innerText?.trim() &&
              parseFloat(getComputedStyle(el).fontSize) < 12,
          )
          .map((el) => el.innerText),
      );
      expect(small, tab).toEqual([]);
    }

    const timeCell = page.getByText("GMT+5:30").first().locator("..");
    expect(
      await timeCell.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
  });
});

for (const width of [320, 360, 390, 768]) {
  test(`at ${width}px the chat button sits in the menu, clear of everything`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/standings/premier_league");
    const nav = page.getByRole("navigation");
    const button = page.getByRole("button", { name: "Chat with Statto" });
    const box = (await button.boundingBox())!;
    const navBox = (await nav.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(navBox.y);
    expect(box.y + box.height).toBeLessThanOrEqual(navBox.y + navBox.height);
    for (const item of await nav.locator("a, button").all()) {
      const other = (await item.boundingBox())!;
      const isApart =
        other.x + other.width <= box.x ||
        other.x >= box.x + box.width ||
        other.y >= box.y + box.height;
      expect(isApart, await item.innerText()).toBe(true);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // The full-screen panel covers the menu, so its own close button must work.
    await button.click();
    const chat = page.getByRole("dialog", { name: "Statto chat" });
    await chat.getByRole("button", { name: "Close Statto" }).click();
    await expect(chat).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(chat.getByPlaceholder("Message…")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(chat).toHaveCount(0);
  });
}

test.describe("matches page", () => {
  test.use({ timezoneId: "America/Denver" });

  const matches = [
    fixture(201, "FINISHED", {
      league: "premier_league",
      date: "2027-01-15T20:00:00Z",
    }),
    fixture(202, "TIMED", {
      league: "premier_league",
      date: "2027-01-16T20:00:00Z",
    }),
    fixture(203, "IN_PLAY", {
      league: "premier_league",
      date: "2027-01-16T17:30:00Z",
      home_score: 2,
      away_score: 0,
    }),
    fixture(204, "POSTPONED", {
      league: "champions_league",
      date: "2027-01-16T20:00:00Z",
    }),
    // The provider's placeholder for a kickoff time that isn't confirmed.
    fixture(205, "SCHEDULED", {
      league: "la_liga",
      date: "2027-01-17T00:00:00Z",
    }),
  ];

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime("2027-01-16T18:00:00Z");
  });

  const refresh = (page: Page) =>
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  test("a match under way shows its stage", async ({ page }) => {
    const stages = {
      IN_PLAY: "Live",
      PAUSED: "HT",
      EXTRA_TIME: "ET",
      PENALTY_SHOOTOUT: "Pens",
    };
    const underWay = Object.keys(stages).map((status, i) =>
      fixture(300 + i, status, {
        league: "champions_league",
        date: `2027-01-16T17:0${i}:00Z`,
        home_score: i,
        away_score: 0,
      }),
    );
    await page.route("**/api/matches", (r) =>
      r.fulfill({ json: { matches: underWay, stale: false } }),
    );
    await page.goto("/matches");
    for (const [i, stage] of Object.values(stages).entries()) {
      await expect(
        page.getByRole("main").getByRole("button", { name: `${i}–0` }),
      ).toContainText(`${i}–0${stage}`);
    }
  });

  test("shows every league by day, live first, and opens a match", async ({
    page,
  }) => {
    await page.route("**/api/matches", (r) =>
      r.fulfill({ json: { matches, stale: false } }),
    );
    await page.route("**/api/match/205", (r) =>
      r.fulfill({
        json: {
          ...matchDetail("SCHEDULED"),
          id: 205,
          utc_date: "2027-01-17T00:00:00Z",
          score: {
            full_time: { home: null, away: null },
            half_time: { home: null, away: null },
            penalties: null,
            duration: "REGULAR",
          },
        },
      }),
    );
    await page.goto("/standings/premier_league");
    await page.getByRole("link", { name: "Matches", exact: true }).click();

    const day = (name: string) => page.getByRole("button", { name });
    await expect(day("Today")).toHaveAttribute("aria-pressed", "true");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading")).toHaveText([
      "Matches",
      "Today",
      "Premier League",
      "Champions League",
      "Tomorrow",
      "La Liga",
    ]);
    const rows = main.getByRole("button", { name: /Arsenal/ });
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("2–0");
    await expect(rows.nth(1)).toContainText(/1:00 PM(?! MST)/);
    await expect(main.getByText("Sat, Jan 16")).toBeVisible();
    await expect(main.getByText("3 matches · MST")).toBeVisible();
    await expect(rows.nth(2)).toContainText("Postponed");
    await expect(rows.nth(3)).toContainText("TBC");

    await day("Yesterday").click();
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText("1 - 1");

    await day("Tomorrow").click();
    await expect(rows).toHaveText([/TBC/]);
    await rows.click();
    const drawer = page.getByRole("dialog", { name: "Match details" });
    await expect(drawer.getByText("TBC")).toBeVisible();
    await expect(drawer.getByText("Sun, Jan 17")).toHaveCount(2);
  });

  test("each day names its own time zone when the clocks change", async ({
    page,
  }) => {
    await page.clock.setFixedTime("2027-03-13T18:00:00Z");
    await page.route("**/api/matches", (r) =>
      r.fulfill({
        json: {
          matches: ["2027-03-13T20:00:00Z", "2027-03-14T20:00:00Z"].map(
            (date, i) => fixture(600 + i, "TIMED", { league: "la_liga", date }),
          ),
          stale: false,
        },
      }),
    );
    await page.goto("/matches");
    const days = page.locator("main section");
    await expect(days.nth(0)).toContainText(/1 match · MST.*1:00 PM/);
    await expect(days.nth(1)).toContainText(/1 match · MDT.*2:00 PM/);
  });

  for (const width of [320, 768]) {
    test(`at ${width}px long club names are shown in full`, async ({
      page,
    }) => {
      await page.route("**/api/matches", (r) =>
        r.fulfill({
          json: {
            matches: [
              fixture(700, "TIMED", {
                league: "la_liga",
                date: "2027-01-16T17:30:00Z",
                home_team: "Real Racing Club de Santander",
                away_team: "Borussia Mönchengladbach",
              }),
              fixture(701, "TIMED", {
                league: "la_liga",
                date: "2027-01-16T17:30:00Z",
                home_team: "Nottingham Forest FC",
                away_team: "RC Deportivo La Coruña",
              }),
              fixture(702, "TIMED", {
                league: "la_liga",
                date: "2027-01-16T17:30:00Z",
                home_team: "Sunderland AFC",
                away_team: "AFC Bournemouth",
              }),
            ],
            stale: false,
          },
        }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/matches");
      for (const name of [
        "Racing Santander",
        "Mönchengladbach",
        "Nottingham Forest",
        "Deportivo La Coruña",
      ]) {
        const isCut = await page
          .getByText(name, { exact: true })
          .evaluate(
            (el) =>
              el.scrollHeight > el.clientHeight ||
              el.scrollWidth > el.clientWidth,
          );
        expect(isCut, name).toBe(false);
      }
      // One line each: a single word must not split.
      for (const name of ["Sunderland", "Bournemouth"]) {
        const box = await page.getByText(name, { exact: true }).boundingBox();
        expect(box?.height, name).toBeLessThan(24);
      }
    });
  }

  for (const width of [390, 1440]) {
    test(`at ${width}px every league and match sits on the centre line`, async ({
      page,
    }) => {
      const day = (id: number, date: string, leagues: string[]) =>
        leagues.map((league, i) => fixture(id + i, "TIMED", { league, date }));
      await page.route("**/api/matches", (r) =>
        r.fulfill({
          json: {
            matches: [
              ...[
                { status: "TIMED", home_team: "Real Racing Club de Santander" },
                { status: "POSTPONED", away_team: "Elche CF" },
                { status: "FINISHED", home_team: "Getafe CF" },
                { status: "SCHEDULED", away_team: "RC Deportivo La Coruña" },
              ].map(({ status, ...teams }, i) =>
                fixture(400 + i, status, {
                  league: "la_liga",
                  date: "2027-01-16T20:00:00Z",
                  ...teams,
                }),
              ),
              ...day(500, "2027-01-17T20:00:00Z", [
                "premier_league",
                "la_liga",
                "la_liga",
                "la_liga",
                "serie_a",
                "ligue_1",
              ]),
            ],
            stale: false,
          },
        }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/matches");
      const panels = page.locator("main section");
      const centres = (panel: number, role: "heading" | "button") =>
        panels
          .nth(panel)
          .getByRole(role)
          .evaluateAll((all) =>
            all.map((el) => {
              const box = el.getBoundingClientRect();
              return box.x + box.width / 2;
            }),
          );
      const middle = await page.evaluate(
        () => document.documentElement.clientWidth / 2,
      );
      await expect(panels).toHaveCount(2);
      for (const panel of [0, 1]) {
        const [, ...leagues] = await centres(panel, "heading");
        const rows = await centres(panel, "button");
        expect(leagues).toHaveLength(panel === 0 ? 1 : 4);
        expect(rows).toHaveLength(panel === 0 ? 4 : 6);
        for (const x of [...leagues, ...rows]) {
          expect(x).toBeCloseTo(middle, 1);
        }
      }

      // The badges sit either side of the time or score, so they show where it is.
      for (const row of await panels.first().getByRole("button").all()) {
        const [home, away] = await row
          .locator("img")
          .evaluateAll((all) =>
            all.map((el) => el.getBoundingClientRect().toJSON()),
          );
        expect((home.left + away.right) / 2).toBeCloseTo(middle, 1);
        expect(home.y).toBe(away.y);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }

  test("opens on the next match day, and says when a day is empty", async ({
    page,
  }) => {
    await page.route("**/api/matches", (r) =>
      r.fulfill({ json: { matches: matches.slice(4), stale: false } }),
    );
    await page.goto("/matches");
    const tomorrow = page.getByRole("button", { name: "Tomorrow" });
    await expect(tomorrow).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Today" }).click();
    await expect(page.getByText(/No matches today/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Arsenal/ })).toBeVisible();
  });

  test("updates by itself, and keeps the matches when that fails", async ({
    page,
  }) => {
    let answer: { status?: number; json: unknown } = { status: 503, json: {} };
    await page.route("**/api/matches", (r) => r.fulfill(answer));
    await page.goto("/matches");
    await expect(page.getByText("Couldn't load the matches.")).toBeVisible();

    answer = { json: { matches, stale: false } };
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("2–0")).toBeVisible();
    const notice = page.getByText(/Live updates are delayed/);
    await expect(notice).toHaveCount(0);

    answer = { status: 503, json: {} };
    await refresh(page);
    await expect(notice).toBeVisible();
    await expect(page.getByText("2–0")).toBeVisible();

    const goal = { ...matches[2], home_score: 3 };
    answer = { json: { matches: [goal], stale: false } };
    await refresh(page);
    await expect(page.getByText("3–0")).toBeVisible();
    await expect(notice).toHaveCount(0);

    answer = { json: { matches: [goal], stale: true } };
    await refresh(page);
    await expect(notice).toBeVisible();
  });
});

test.describe("favourite club", () => {
  const matches = [
    fixture(301, "TIMED", {
      league: "la_liga",
      date: "2027-01-16T20:00:00Z",
      home_team: "Real Betis",
      home_team_id: 90,
      away_team: "Getafe CF",
      away_team_id: 82,
    }),
    fixture(302, "TIMED", {
      league: "premier_league",
      date: "2027-01-18T20:00:00Z",
    }),
  ];

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime("2027-01-16T18:00:00Z");
    await page.route("**/api/matches", (r) =>
      r.fulfill({ json: { matches, stale: false } }),
    );
  });

  test("is picked once, remembered, shown first and marked everywhere", async ({
    page,
  }) => {
    await page.goto("/matches");
    const main = page.getByRole("main");
    const hint = page.getByText(/Tap the star on any club/);
    await expect(hint).toBeVisible();

    await page.goto("/standings/premier_league");
    const row = page.getByRole("button", { name: /^1\s*Arsenal/ });
    await expect(row).not.toContainText("Your club");
    const height = (await row.boundingBox())!.height;
    await row.click();
    const drawer = page.getByRole("dialog", { name: "Club details" });
    const star = drawer.getByRole("button", { name: "Your club" });
    await expect(star).toHaveAttribute("aria-pressed", "false");
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(row).toContainText("Your club");
    expect((await row.boundingBox())!.height).toBe(height);

    // Arsenal don't play today, so the card shows their next match.
    await page.goto("/matches");
    const card = main.locator("section").first();
    await expect(card.getByRole("link", { name: "Arsenal" })).toHaveAttribute(
      "href",
      "/club/57",
    );
    await expect(card).toContainText("Mon, Jan 18");
    await expect(card.getByRole("button")).toContainText("Your club");
    await expect(hint).toHaveCount(0);
    await expect(main.getByRole("button", { name: /Betis/ })).not.toContainText(
      "Your club",
    );
  });

  test("an away favourite is named right, fits a phone, and updates other tabs", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/matches");
    const row = page.getByRole("button", { name: /Betis/ });
    await expect(row).toBeVisible();

    const otherTab = await page.context().newPage();
    await otherTab.goto("/news");
    await otherTab.evaluate(() =>
      localStorage.setItem(
        "soccer_hub_favourite_club",
        '{"id":82,"name":"Getafe CF"}',
      ),
    );
    // Once in the card and once in the league's list.
    await expect(row).toHaveCount(2);
    for (const each of await row.all()) {
      await expect(each).toHaveText(/Betis.*Getafe\s*Your club/);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });

  test("a favourite low in a long table doesn't stretch the page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.route("**/api/dashboard?**", (r) =>
      r.fulfill({
        json: {
          ...dashboard,
          standings: Array.from({ length: 36 }, (_, i) => ({
            ...dashboard.standings[0],
            position: i + 1,
            team: `Club ${i + 1}`,
            team_id: 1000 + i,
          })),
        },
      }),
    );
    await page.goto("/standings/champions_league");
    const last = page.getByRole("button", { name: /Club 36/ });
    await expect(last).toBeAttached();
    const height = () =>
      page.evaluate(() => document.documentElement.scrollHeight);
    const before = await height();
    await page.evaluate(() =>
      localStorage.setItem(
        "soccer_hub_favourite_club",
        '{"id":1035,"name":"Club 36"}',
      ),
    );
    await page.reload();
    await expect(last).toContainText("Your club");
    expect(await height()).toBe(before);
  });

  test("another club replaces it, and tapping the star again removes it", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("isSeeded")) {
        sessionStorage.setItem("isSeeded", "1");
        localStorage.setItem(
          "soccer_hub_favourite_club",
          '{"id":57,"name":"Arsenal FC"}',
        );
      }
    });
    await page.goto("/club/7");
    const star = page.getByRole("button", { name: "Your club" });
    await expect(star).toHaveAttribute("aria-pressed", "false");
    await star.click();

    await page.goto("/matches");
    const card = page.getByRole("main").locator("section").first();
    await expect(card).toContainText("Server Town");
    await expect(card).toContainText(
      "No match this week in the leagues we cover.",
    );
    await card.getByRole("link", { name: "Server Town" }).click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "false");
    await page.goto("/matches");
    await expect(page.getByText(/Tap the star on any club/)).toBeVisible();
  });

  test("a browser that blocks storage still shows the matches", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(Storage.prototype, "getItem", {
        value: () => {
          throw new DOMException("Blocked", "SecurityError");
        },
      }),
    );
    await page.goto("/matches");
    await expect(page.getByRole("button", { name: /Betis/ })).toBeVisible();
  });
});
