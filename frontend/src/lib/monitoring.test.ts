import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
const startSentry = vi.fn(() => send);
vi.mock("./sentryClient", () => ({ startSentry }));

function errorEvent(error: Error): Event {
  return Object.assign(new Event("error"), { error });
}

describe("monitoring", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { readyState: "loading" });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("holds early errors until the page has loaded, then sends each once", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@example.com/1");
    const { reportError, startMonitoring } = await import("./monitoring");
    const [thrown, caught, late] = [new Error(), new Error(), new Error()];

    startMonitoring();
    window.dispatchEvent(errorEvent(thrown));
    reportError(caught);
    expect(startSentry).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    await vi.waitFor(() =>
      expect(send.mock.calls.map(([error]) => error)).toEqual([thrown, caught]),
    );

    reportError(late);
    expect(send).toHaveBeenLastCalledWith(late);
    // Sentry's own listeners have taken over, so ours must not report it again.
    window.dispatchEvent(errorEvent(new Error()));
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("does nothing without a DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    vi.stubGlobal("document", { readyState: "complete" });
    const { reportError, startMonitoring } = await import("./monitoring");

    startMonitoring();
    reportError(new Error());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(startSentry).not.toHaveBeenCalled();
  });
});
