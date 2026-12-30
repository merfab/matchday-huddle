import { expect, test } from "@playwright/test";

const crest = "https://crests.football-data.org/57.png";
const shirt = "https://fantasy.premierleague.com/dist/img/shirts/shirt_3.webp";

test("the content policy allows what pages use and blocks everything else", async ({
  page,
}) => {
  const blocked: string[] = [];
  await page.exposeFunction("onBlocked", (uri: string) => blocked.push(uri));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { onBlocked: (uri: string) => void }).onBlocked(
        e.blockedURI,
      );
    });
  });
  await page.route(/crests\.football-data|fantasy\.premierleague/, (r) =>
    r.fulfill({ contentType: "image/svg+xml", body: "<svg/>" }),
  );

  for (const path of [
    "/standings/premier_league",
    "/news",
    "/worldcup",
    "/fpl",
    "/club/7",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
  }
  const load = (src: string, tag: "img" | "script") =>
    page.evaluate(
      ([url, name]) =>
        new Promise((resolve) => {
          const element = document.createElement(name) as HTMLImageElement;
          element.onload = () => resolve("loaded");
          element.onerror = () => resolve("failed");
          element.src = url;
          document.body.append(element);
        }),
      [src, tag] as const,
    );
  await load(crest, "img");
  await load(shirt, "img");
  expect(blocked, "nothing the site needs is blocked").toEqual([]);

  await page.route("https://evil.example/**", (r) =>
    r.fulfill({ contentType: "text/javascript", body: "" }),
  );
  expect(await load("https://evil.example/x.js", "script")).toBe("failed");
  expect(blocked).toEqual(["https://evil.example/x.js"]);
});

test("every page carries the security headers", async ({ request }) => {
  for (const path of ["/news", "/a-page-that-does-not-exist"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["x-powered-by"]).toBeUndefined();
  }
});
