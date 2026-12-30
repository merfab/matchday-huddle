import { useEffect, useEffectEvent } from "react";

const STALE_AFTER_MS = 5 * 60_000;

// Refreshes when the page opens (its server copy can be hours old) and when someone comes back
// to it. The wait keeps the page still for a reader who opens a link and returns.
export function useRefresh(refresh: () => Promise<unknown>) {
  const onRefresh = useEffectEvent(refresh);

  useEffect(() => {
    let refreshedAt = 0;
    const refreshIfStale = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - refreshedAt >= STALE_AFTER_MS
      ) {
        refreshedAt = Date.now();
        onRefresh().catch((err) => {
          refreshedAt = 0; // try again on the next return
          console.error("Refresh failed:", err);
        });
      }
    };
    refreshIfStale();
    document.addEventListener("visibilitychange", refreshIfStale);
    return () =>
      document.removeEventListener("visibilitychange", refreshIfStale);
  }, []);
}
