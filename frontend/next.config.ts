import type { NextConfig } from "next";

import { withSentryConfig } from "@sentry/nextjs/config";

const isDev = process.env.NODE_ENV === "development";
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

// Everything a page may load; the browser blocks the rest. Next puts its data in inline scripts,
// and allowing only those by nonce would mean building every page per visit, so inline stays on.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://crests.football-data.org https://fantasy.premierleague.com",
  [
    "connect-src 'self'",
    process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000",
    sentryDsn && new URL(sentryDsn).origin,
  ]
    .filter(Boolean)
    .join(" "),
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The API sends the same set, apart from the content policy (backend/app.py).
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ],
    },
  ],
  // The repo root has a package-lock.json (husky/lint-staged tooling), so Next
  // would otherwise infer the workspace root one level up. Pin it to frontend/.
  outputFileTracingRoot: __dirname,
  // E2E runs its own server; a separate build dir keeps it from clobbering `next dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Stop `next dev` writing its own AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Vercel's free plan resizes 5,000 images a month, and anyone can call the resizer, so it
  // accepts only club badges, without a query string, at the sizes we show.
  images: {
    imageSizes: [32, 48, 64, 96],
    deviceSizes: [128],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "crests.football-data.org",
        search: "",
      },
    ],
  },
};

// Readable stack traces: with SENTRY_AUTH_TOKEN set, the build uploads source maps
// to Sentry and deletes them, so they are never public.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { upload: Boolean(process.env.SENTRY_AUTH_TOKEN) },
  telemetry: false,
  suppressOnRouterTransitionStartWarning: true,
});
