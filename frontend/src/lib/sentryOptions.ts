import type { BrowserOptions, NodeOptions } from "@sentry/nextjs";

import { KEEP_LAST_PAGE } from "./isr";

// Errors only. By default the SDK also collects cookies, headers, request bodies,
// IP addresses and a trail of clicks and requests, which could hold chat questions,
// bracket names and emails.
export const SENTRY_OPTIONS = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Sessions would report every visit, not just errors.
  integrations: (defaults: { name: string }[]) =>
    defaults.filter(({ name }) => !name.endsWith("Session")),
  ignoreErrors: [KEEP_LAST_PAGE],
  maxBreadcrumbs: 0,
  tracePropagationTargets: [],
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    stackFrameVariables: false,
  },
} satisfies BrowserOptions & NodeOptions;
