"use client";

import { cn } from "@/lib/cn";
import {
  type FavouriteClub,
  setFavouriteClub,
  useFavouriteClub,
} from "@/lib/favouriteClub";

function StarIcon({
  className,
  isFilled = true,
}: {
  className: string;
  isFilled?: boolean;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={className}
      fill={isFilled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
    >
      <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z" />
    </svg>
  );
}

export function FavouriteStar({ className }: { className?: string }) {
  return (
    <span className={cn("relative shrink-0 text-amber-300", className)}>
      <StarIcon className="h-2.5 w-2.5" />
      <span className="sr-only">Your club</span>
    </span>
  );
}

export function FavouriteButton({
  club: { id, name },
}: {
  club: FavouriteClub;
}) {
  const isFavourite = useFavouriteClub()?.id === id;
  return (
    <button
      type="button"
      aria-label="Your club"
      aria-pressed={isFavourite}
      title={isFavourite ? "Remove as your club" : "Make this your club"}
      onClick={() => setFavouriteClub(isFavourite ? null : { id, name })}
      className={cn(
        "ml-auto grid h-10 w-10 shrink-0 place-items-center self-start rounded-full transition hover:bg-white/10",
        isFavourite ? "text-amber-300" : "text-slate-400 hover:text-white",
      )}
    >
      <StarIcon className="h-5 w-5" isFilled={isFavourite} />
    </button>
  );
}
