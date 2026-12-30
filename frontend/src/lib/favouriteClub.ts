import { useMemo, useSyncExternalStore } from "react";

export interface FavouriteClub {
  id: number;
  name: string;
}

const STORAGE_KEY = "soccer_hub_favourite_club";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Fires only for changes made in other tabs.
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

// Browsers can block storage, and then even reading it throws.
function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function parseFavourite(stored: string | null): FavouriteClub | null {
  try {
    const club = JSON.parse(stored ?? "null");
    return typeof club?.id === "number" && typeof club.name === "string"
      ? club
      : null;
  } catch {
    return null;
  }
}

export function setFavouriteClub(club: FavouriteClub | null) {
  try {
    if (club) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(club));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch (error) {
    console.error("Couldn't save the favourite club:", error);
  }
  listeners.forEach((listener) => listener());
}

// null on the server and while hydrating, so the server HTML matches
export function useFavouriteClub(): FavouriteClub | null {
  const stored = useSyncExternalStore(subscribe, readStored, () => null);
  return useMemo(() => parseFavourite(stored), [stored]);
}
