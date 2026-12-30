import { expect, test } from "@playwright/test";

test("a crash is reported to Sentry with nothing personal in it", async ({
  page,
  context,
  baseURL,
}) => {
  const sent: string[] = [];
  await page.route("**/api/1/envelope/**", (route) => {
    sent.push(route.request().postData() ?? "");
    return route.fulfill({ json: {} });
  });
  await context.addCookies([
    { name: "session", value: "cookie-secret", url: baseURL },
  ]);

  const sentryLoaded = page.waitForFunction(() => "__SENTRY__" in window);
  await page.goto("/bracket-that-does-not-exist?email=query-secret");
  await sentryLoaded;
  await page.waitForTimeout(500);
  expect(sent, "a visit without errors sends nothing").toEqual([]);

  await page.addScriptTag({
    content:
      "console.log('console-secret'); setTimeout(() => { throw new Error('boom'); })",
  });

  await expect.poll(() => sent.length).toBe(1);
  await page.waitForTimeout(500);
  expect(sent, "reported once").toHaveLength(1);
  expect(sent[0]).toContain("boom");
  expect(sent[0]).toContain("/bracket-that-does-not-exist");
  expect(sent[0]).toContain('"infer_ip":"never"');
  expect(sent[0]).not.toMatch(/(query|cookie|console)-secret/);
});
