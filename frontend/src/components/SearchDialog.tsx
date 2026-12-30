"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { cn } from "@/lib/cn";
import { getDisplayName } from "@/lib/teamNames";

interface SearchResults {
  teams: {
    id: number;
    name: string;
    crest: string | null;
    competition: string;
  }[];
  players: { id: number; name: string; team: string; team_id: number }[];
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export function SearchButton() {
  const [isOpen, setIsOpen] = useState(false);
  const [isNavigating, startNavigation] = useTransition();
  const router = useRouter();
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isTyping = (e.target as HTMLElement).closest("input, textarea");
      if (
        (e.key === "k" && (e.metaKey || e.ctrlKey)) ||
        (e.key === "/" && !isTyping)
      ) {
        e.preventDefault();
        setIsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Search teams and players"
        onClick={() => setIsOpen(true)}
        className={cn(
          "grid h-8 w-8 place-items-center rounded-full text-slate-400 transition hover:bg-white/5 hover:text-white",
          isNavigating && "animate-pulse bg-accent-400/30 text-white",
        )}
      >
        <svg
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z"
          />
        </svg>
      </button>
      {isOpen && (
        <SearchDialog
          onClose={close}
          onNavigate={(href) => {
            close();
            startNavigation(() => router.push(href));
          }}
        />
      )}
    </>
  );
}

function SearchDialog({
  onClose,
  onNavigate,
}: {
  onClose: () => void;
  onNavigate: (href: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{
    q: string;
    data: SearchResults | null;
  } | null>(null);
  const latest = useRef("");
  const q = query.trim();

  // Native modal: focus trap, inert page and Escape come from the browser.
  useEffect(() => {
    dialogRef.current?.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    latest.current = q;
    if (q.length < 2) {
      return;
    }
    const timer = setTimeout(async () => {
      let data: SearchResults | null = null;
      try {
        const res = await fetch(
          `${API_BASE}/api/search?q=${encodeURIComponent(q)}`,
        );
        data = res.ok ? await res.json() : null;
      } catch (err) {
        console.error("Search failed:", err);
      }
      if (latest.current === q) {
        setResults({ q, data });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  const data = results?.q === q ? results.data : undefined;
  const links = [
    ...(data?.teams.map((t) => `/club/${t.id}`) ?? []),
    ...(data?.players.map(
      (p) =>
        `/player/${p.id}?club=${p.team_id}&clubName=${encodeURIComponent(p.team)}`,
    ) ?? []),
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="panel-surface mt-[12vh] w-[calc(100%-2rem)] max-w-lg overflow-hidden p-0 text-slate-200 backdrop:bg-slate-950/70 backdrop:backdrop-blur-xs"
    >
      <input
        type="text"
        enterKeyHint="search"
        aria-label="Search teams and players"
        placeholder="Search teams and players…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && links[0]) {
            onNavigate(links[0]);
          }
        }}
        className="w-full border-b border-white/10 bg-transparent px-5 py-4 text-base text-white placeholder-slate-500 focus:outline-hidden"
      />
      <p className="sr-only" aria-live="polite">
        {data && `${data.teams.length} teams, ${data.players.length} players`}
      </p>
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {q.length < 2 ? (
          <Hint>Type at least 2 letters. Try a club or a goalscorer.</Hint>
        ) : data === undefined ? (
          <Hint>Searching…</Hint>
        ) : data === null ? (
          <Hint>
            Search is unavailable right now. Please try again shortly.
          </Hint>
        ) : !links.length ? (
          <Hint>No teams or scorers match “{q}”.</Hint>
        ) : (
          <>
            <ResultGroup title="Teams">
              {data.teams.map((t) => (
                <ResultLink
                  key={t.id}
                  href={`/club/${t.id}`}
                  onNavigate={onNavigate}
                >
                  {t.crest ? (
                    <Image src={t.crest} alt="" width={20} height={20} />
                  ) : (
                    <span className="h-5 w-5" />
                  )}
                  <span className="text-white">{getDisplayName(t.name)}</span>
                  <span className="ml-auto text-xs text-slate-500">
                    {t.competition}
                  </span>
                </ResultLink>
              ))}
            </ResultGroup>
            <ResultGroup title="Players">
              {data.players.map((p) => (
                <ResultLink
                  key={p.id}
                  href={`/player/${p.id}?club=${p.team_id}&clubName=${encodeURIComponent(p.team)}`}
                  onNavigate={onNavigate}
                >
                  <span className="text-white">{p.name}</span>
                  <span className="ml-auto text-xs text-slate-500">
                    {getDisplayName(p.team)}
                  </span>
                </ResultLink>
              ))}
            </ResultGroup>
          </>
        )}
      </div>
    </dialog>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 py-6 text-center text-sm text-slate-500">{children}</p>
  );
}

function ResultGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode[];
}) {
  return children.length ? (
    <div className="mb-1">
      <h3 className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {title}
      </h3>
      {children}
    </div>
  ) : null;
}

function ResultLink({
  href,
  onNavigate,
  children,
}: {
  href: string;
  onNavigate: (href: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      onNavigate={(e) => {
        e.preventDefault();
        onNavigate(href);
      }}
      className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition hover:bg-white/6 focus:bg-white/6 focus:outline-hidden"
    >
      {children}
    </Link>
  );
}
