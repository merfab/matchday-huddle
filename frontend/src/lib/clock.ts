import { useSyncExternalStore } from "react";

// Clock-dependent text ("3h ago") renders only in the browser: the server's clock and zone,
// or an ISR page served later, would bake in text the browser can't match. Shared by every
// subscriber; read on the first subscribe, ticked each minute, reset when the last one leaves.
let now: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

export function subscribeClock(onChange: () => void) {
  listeners.add(onChange);
  if (listeners.size === 1) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((listener) => listener());
    }, 60_000);
  }
  onChange();
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
      now = null;
    }
  };
}

export const readClock = () => now;

export function useNow(): number | null {
  return useSyncExternalStore(subscribeClock, readClock, () => null);
}

export function formatArticleAge(dateStr: string, at: number | null): string {
  const date = new Date(dateStr);
  if (!dateStr || at === null || Number.isNaN(date.getTime())) {
    return "";
  }
  const hours = Math.floor((at - date.getTime()) / (1000 * 60 * 60));
  if (hours < 1) {
    return "Just now";
  }
  if (hours < 24) {
    return `${hours}h ago`;
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
