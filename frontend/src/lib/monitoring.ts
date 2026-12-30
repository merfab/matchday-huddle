// Sentry adds about 40% to a page's scripts, so it loads after the page has.
// Errors from before then wait in `queued`.
let send: ((error: unknown) => void) | null = null;
const queued: unknown[] = [];

export function reportError(error: unknown): void {
  if (send) {
    send(error);
  } else if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
    queued.push(error);
  }
}

function onError(event: ErrorEvent): void {
  reportError(event.error ?? event.message);
}

function onRejection(event: PromiseRejectionEvent): void {
  reportError(event.reason);
}

async function loadSentry(): Promise<void> {
  const { startSentry } = await import("./sentryClient");
  // Sentry installs its own listeners.
  window.removeEventListener("error", onError);
  window.removeEventListener("unhandledrejection", onRejection);
  send = startSentry();
  queued.splice(0).forEach(send);
}

export function startMonitoring(): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) {
    return;
  }
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  if (document.readyState === "complete") {
    void loadSentry();
  } else {
    window.addEventListener("load", () => void loadSentry(), { once: true });
  }
}
