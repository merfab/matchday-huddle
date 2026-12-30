import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
    const { init } = await import("@sentry/nextjs");
    const { SENTRY_OPTIONS } = await import("@/lib/sentryOptions");
    init(SENTRY_OPTIONS);
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  ...args
) => {
  if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
    const { captureRequestError } = await import("@sentry/nextjs");
    captureRequestError(...args);
  }
};
