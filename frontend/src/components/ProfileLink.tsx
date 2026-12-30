"use client";

import type { ComponentProps } from "react";

import Link, { useLinkStatus } from "next/link";

import { cn } from "@/lib/cn";

// For club and player pages. Preloading them would use up the data provider's request
// limit, so a first visit can take a moment: the link lights up until the page is ready.
export function ProfileLink({
  className,
  children,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link {...props} prefetch={false} className={cn("relative", className)}>
      {children}
      <PendingHint />
    </Link>
  );
}

function PendingHint() {
  const { pending: isPending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 rounded-[inherit] opacity-0",
        // Delayed, so a page that opens at once doesn't flash.
        isPending && "opacity-100 transition-opacity delay-150",
      )}
    >
      <span className="block h-full animate-pulse rounded-[inherit] motion-reduce:animate-none bg-accent-400/30" />
    </span>
  );
}
