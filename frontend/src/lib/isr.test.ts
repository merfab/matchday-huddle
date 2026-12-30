import { afterEach, describe, expect, it, vi } from "vitest";

import { KEEP_LAST_PAGE, noneOrKeepLastPage } from "./isr";

describe("noneOrKeepLastPage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const error = new Error("API down");

  it("rethrows at production runtime so Next keeps the last good page", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    expect(() => noneOrKeepLastPage(error)).toThrow(
      expect.objectContaining({ message: KEEP_LAST_PAGE, cause: error }),
    );
  });

  it("returns null during the production build, which has no last page", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    expect(noneOrKeepLastPage(error)).toBeNull();
  });

  it("returns null in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(noneOrKeepLastPage(error)).toBeNull();
  });
});
