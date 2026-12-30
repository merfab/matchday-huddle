import { defineConfig, devices } from "@playwright/test";

// Locally, avoid the dev server on :3000: its SSR would fetch real data the mocks can't intercept.
const port = Number(process.env.PORT || (process.env.CI ? 3000 : 3100));
const apiPort = port + 1;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  // `next dev` compiles routes on demand; parallel first hits race and break hydration.
  workers: process.env.CI ? undefined : 1,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["html"], ["github"]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node tests/e2e/api.mjs",
      port: apiPort,
      reuseExistingServer: !process.env.CI,
      env: { PORT: String(apiPort) },
    },
    {
      command: process.env.CI
        ? `npm run build && npm run start -- --port ${port}`
        : `npm run dev -- --port ${port}`,
      port,
      reuseExistingServer: !process.env.CI,
      env: {
        NEXT_PUBLIC_API_URL: `http://localhost:${apiPort}`,
        // Another origin, so the crash test also proves the content policy lets reports out.
        NEXT_PUBLIC_SENTRY_DSN: "https://key@sentry.example/1",
        NEXT_DIST_DIR: process.env.CI ? ".next" : ".next-e2e",
      },
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
