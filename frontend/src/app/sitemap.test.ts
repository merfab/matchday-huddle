import { afterEach, describe, expect, it, vi } from "vitest";

import sitemap from "./sitemap";

describe("sitemap", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const paths = async () =>
    (await sitemap()).map((entry) => new URL(entry.url).pathname);

  it("lists the leagues, main pages, clubs and scorers", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ teams: [57], players: [9] }),
    );
    expect(await paths()).toEqual(
      expect.arrayContaining([
        "/matches",
        "/standings/champions_league",
        "/news",
        "/club/57",
        "/player/9",
      ]),
    );
  });

  it("never replaces the full list with a short one when the API fails", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    expect(await paths()).toHaveLength(10);
    vi.stubEnv("NODE_ENV", "production");
    await expect(sitemap()).rejects.toThrow();
  });
});
