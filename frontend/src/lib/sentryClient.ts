import { captureException, init } from "@sentry/nextjs";

import { SENTRY_OPTIONS } from "./sentryOptions";

export function startSentry(): (error: unknown) => void {
  init(SENTRY_OPTIONS);
  return (error) => {
    captureException(error);
  };
}
