// Sentry ignores this message: visitors still see a working page.
export const KEEP_LAST_PAGE = "Refresh failed, keeping the last page";

// Throwing during ISR revalidation keeps serving the last good page.
export function keepLastPage(error: unknown): never {
  throw new Error(KEEP_LAST_PAGE, { cause: error });
}

// For pages made at build time: build and dev have no last page to keep.
export function noneOrKeepLastPage(error: unknown): null {
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return null;
  }
  return keepLastPage(error);
}
