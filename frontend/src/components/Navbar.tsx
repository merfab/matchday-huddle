"use client";

import { useEffect, useRef, useState } from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { SearchButton } from "@/components/SearchDialog";
import { cn } from "@/lib/cn";
import { LEAGUES } from "@/types";

const sections = [
  { href: "/news", label: "News" },
  { href: "/fpl", label: "FPL" },
];

const strip = [
  { href: "/matches", label: "Matches" },
  ...LEAGUES.map(({ id, name }) => ({
    href: `/standings/${id}`,
    label: name,
  })),
];

// One pill language for every nav item — leagues and sections are peers.
const pill =
  "px-2 min-[360px]:px-3 py-1.5 whitespace-nowrap rounded-full text-xs sm:text-sm font-medium transition";
const pillActive = "bg-accent-500/25 text-white ring-1 ring-accent-400/40";
const pillIdle = "text-slate-400 hover:text-white hover:bg-white/5";

export function Navbar() {
  const pathname = usePathname();

  return (
    <nav className="sticky top-0 z-50 border-b border-white/10 bg-slate-950/80 backdrop-blur-md">
      <div className="max-w-360 mx-auto px-4">
        {/* Top tier: brand + sections */}
        {/* Below lg the right end is left free for the chat button (ChatDock). */}
        <div className="flex items-center justify-between h-14 pr-9 lg:pr-0">
          <Link href="/" className="flex items-center gap-2 rounded-md">
            <div className="w-8 h-8 bg-linear-to-br from-fuchsia-500 to-violet-600 rounded-lg flex items-center justify-center text-lg">
              ⚽
            </div>
            <div className="hidden sm:block">
              <span className="font-semibold text-base tracking-wide text-violet-300">
                Matchday Huddle
              </span>
              <p className="text-xs text-slate-400 uppercase tracking-[0.18em]">
                Live Match Intelligence
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-1">
            {sections.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  pill,
                  pathname?.startsWith(item.href) ? pillActive : pillIdle,
                )}
              >
                {item.label}
              </Link>
            ))}
            <SearchButton />
          </div>
        </div>

        {/* Bottom tier: scrollable strip of matches and leagues */}
        <LeagueStrip pathname={pathname} />
      </div>
    </nav>
  );
}

function LeagueStrip({ pathname }: { pathname: string | null }) {
  const activeRef = useRef<HTMLAnchorElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const [isHidden, setIsHidden] = useState({ left: false, right: false });

  // Keep the active page in view when navigating (esp. on mobile where the
  // strip scrolls). `block: "nearest"` avoids nudging the page vertically.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [pathname]);

  const measure = () => {
    const el = stripRef.current;
    if (el) {
      // A pixel of slack: zoomed browsers report fractional scroll positions.
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setIsHidden((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    }
  };

  useEffect(() => {
    // Also reports once on observe, which gives the first measurement.
    const observer = new ResizeObserver(measure);
    observer.observe(stripRef.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative border-t border-white/5">
      {/* A fade means there is more to scroll to on that side. */}
      {isHidden.left && (
        <div className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-linear-to-r from-slate-950 to-transparent" />
      )}
      {isHidden.right && (
        <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-slate-950 to-transparent" />
      )}

      <div
        ref={stripRef}
        onScroll={measure}
        className="flex gap-1 overflow-x-auto scrollbar-thin py-2.5"
      >
        {strip.map(({ href, label }) => {
          const isActive = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              ref={isActive ? activeRef : undefined}
              aria-current={isActive ? "page" : undefined}
              className={cn(pill, "shrink-0", isActive ? pillActive : pillIdle)}
            >
              {label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
