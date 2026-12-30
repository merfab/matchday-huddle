"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  BracketConfig,
  BracketEntry,
  BracketLeaderboardPayload,
  BracketResultsPayload,
  clearBracketSession,
  createBracketEntry,
  getBracketConfig,
  getBracketLeaderboard,
  getBracketResults,
  getMyBracketEntry,
  saveBracketPicks,
  submitBracket,
  updateBracketProfile,
} from "@/lib/api";
import { clearDownstream } from "@/lib/bracketUtils";
import {
  detectBrowserTimeZone,
  formatDateTimeInTimeZone,
  getTimeZoneShortLabel,
} from "@/lib/timezone";

import { BracketBoard } from "./BracketBoard";
import { BracketLeaderboardPanel } from "./BracketLeaderboardPanel";
import { BracketOnboarding } from "./BracketOnboarding";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const BRACKET_POLL_MS = 60_000;

type Picks = Record<string, string>;
type FormState = {
  name: string;
  email: string;
  location: string;
  timezone?: string | null;
};

export function BracketView() {
  const [config, setConfig] = useState<BracketConfig | null>(null);
  const [entry, setEntry] = useState<BracketEntry | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [form, setForm] = useState<FormState>({
    name: "",
    email: "",
    location: "",
    timezone: null,
  });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [leaderboardData, setLeaderboardData] =
    useState<BracketLeaderboardPayload | null>(null);
  const [officialResults, setOfficialResults] = useState<
    Record<string, string>
  >({});
  const lastSavedRef = useRef<string>("");

  const refreshLeaderboard = useCallback(async (slug: string) => {
    setLeaderboardLoading(true);
    try {
      const data = await getBracketLeaderboard(slug, 100);
      setLeaderboardData(data);
    } catch {
      // Keep bracket interaction available even if leaderboard data fails.
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    let isMounted = true;
    async function init() {
      setLoading(true);
      setError(null);
      try {
        const cfg = await getBracketConfig("wc-2026");
        if (!isMounted) {
          return;
        }
        setConfig(cfg);
        const preferredTz = detectBrowserTimeZone();
        setForm((prev) => ({ ...prev, timezone: preferredTz }));

        try {
          const resultsData = await getBracketResults(cfg.tournament_slug);
          if (isMounted) {
            const map: Record<string, string> = {};
            for (const r of resultsData.results) {
              map[r.match_id] = r.winner_team;
            }
            setOfficialResults(map);
          }
        } catch {
          // Non-critical — bracket works without official results
        }

        try {
          const existingEntry = await getMyBracketEntry(cfg.tournament_slug);
          if (!isMounted) {
            return;
          }
          setEntry(existingEntry);
          setPicks(existingEntry.picks || {});
          setForm({
            ...existingEntry.participant,
            name: isGuestEmailAddress(existingEntry.participant.email)
              ? ""
              : existingEntry.participant.name,
            timezone: preferredTz,
          });
          lastSavedRef.current = JSON.stringify(existingEntry.picks || {});
          setNotice(
            existingEntry.status === "submitted"
              ? "Your submitted bracket was loaded."
              : "Draft loaded.",
          );
        } catch (e) {
          if ((e as Error).message !== "Bracket session not found.") {
            throw e;
          }
        }
        await refreshLeaderboard(cfg.tournament_slug);
      } catch (e) {
        setError((e as Error).message || "Failed to load bracket.");
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }
    init();
    return () => {
      isMounted = false;
    };
  }, [refreshLeaderboard]);

  const canEdit = Boolean(
    entry && entry.status === "draft" && !entry.is_locked && !config?.is_locked,
  );

  // Debounced auto-save picks
  useEffect(() => {
    if (!entry || !config || !canEdit) {
      return;
    }
    const serialized = JSON.stringify(picks);
    if (serialized === lastSavedRef.current) {
      return;
    }
    const timer = setTimeout(async () => {
      setSaving(true);
      setError(null);
      try {
        const res = await saveBracketPicks(picks);
        lastSavedRef.current = JSON.stringify(res.picks || {});
      } catch (e) {
        setError((e as Error).message || "Failed to save picks.");
      } finally {
        setSaving(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [picks, entry, config, canEdit]);

  // Share notice auto-dismiss
  useEffect(() => {
    if (!shareNotice) {
      return;
    }
    const timer = setTimeout(() => setShareNotice(null), 2600);
    return () => clearTimeout(timer);
  }, [shareNotice]);

  // Live updates: SSE-primary with polling fallback
  useEffect(() => {
    if (!config) {
      return;
    }
    const slug = config.tournament_slug;
    let es: EventSource | null = null;
    let pollId: ReturnType<typeof setInterval> | null = null;

    const refreshAll = async () => {
      try {
        const [lb, res] = await Promise.all([
          getBracketLeaderboard(slug, 100),
          getBracketResults(slug),
        ]);
        setLeaderboardData(lb);
        const map: Record<string, string> = {};
        for (const r of (res as BracketResultsPayload).results) {
          map[r.match_id] = r.winner_team;
        }
        setOfficialResults(map);
      } catch {
        // Non-critical — keep showing stale data
      }
    };

    const startPolling = () => {
      if (pollId !== null) {
        return;
      }
      pollId = setInterval(() => {
        if (document.visibilityState === "visible") {
          refreshAll();
        }
      }, BRACKET_POLL_MS);
    };

    try {
      es = new EventSource(
        `${API_BASE}/api/bracket/events?tournament_slug=${slug}`,
      );
      es.onmessage = (e) => {
        try {
          setLeaderboardData(JSON.parse(e.data) as BracketLeaderboardPayload);
        } catch {
          /* ignore malformed */
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling();
      };
    } catch {
      startPolling();
    }

    // Poll results separately (SSE only covers leaderboard)
    const resultsId = setInterval(() => {
      if (document.visibilityState === "visible") {
        getBracketResults(slug)
          .then((res) => {
            const map: Record<string, string> = {};
            for (const r of res.results) {
              map[r.match_id] = r.winner_team;
            }
            setOfficialResults(map);
          })
          .catch(() => {
            /* non-critical */
          });
      }
    }, BRACKET_POLL_MS);

    return () => {
      es?.close();
      if (pollId !== null) {
        clearInterval(pollId);
      }
      clearInterval(resultsId);
    };
  }, [config]);

  const requiredPicks = config?.required_picks || 15;
  const completedPicks = useMemo(() => Object.keys(picks).length, [picks]);
  const isGuestEntry = entry
    ? isGuestEmailAddress(entry.participant.email)
    : false;
  const displayEntryName = entry
    ? displayParticipantName(entry.participant.name, entry.participant.email)
    : "";
  const visibleNotice =
    notice && (entry || notice.toLowerCase().includes("start")) ? notice : null;

  const handleRegister = async (evt: React.FormEvent) => {
    evt.preventDefault();
    if (!config) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createBracketEntry({
        ...form,
        timezone: form.timezone || detectBrowserTimeZone() || undefined,
        tournament_slug: config.tournament_slug,
      });
      setEntry(created);
      setPicks(created.picks || {});
      lastSavedRef.current = JSON.stringify(created.picks || {});
      setNotice(
        created.status === "submitted"
          ? "Bracket already submitted for this email."
          : "Entry created. Start picking your winners.",
      );
      await refreshLeaderboard(config.tournament_slug);
    } catch (e) {
      setError((e as Error).message || "Failed to create entry.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePick = useCallback(
    (matchId: string, team: string) => {
      if (!config || !canEdit) {
        return;
      }
      setPicks((prev) => {
        const next = { ...prev, [matchId]: team };
        clearDownstream(matchId, next, config.flow);
        return next;
      });
    },
    [config, canEdit],
  );

  const handleSubmitBracket = async () => {
    if (!entry || !config) {
      return;
    }
    const nickname = form.name.trim();
    if (!nickname) {
      setError("Nickname is required before submitting.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (nickname !== entry.participant.name) {
        const updated = await updateBracketProfile({
          name: nickname,
          timezone: form.timezone || detectBrowserTimeZone() || undefined,
        });
        setEntry(updated);
        setForm((prev) => ({
          ...prev,
          name: updated.participant.name,
          timezone: updated.participant.timezone,
        }));
      }
      const res = await submitBracket();
      setEntry((prev) =>
        prev
          ? {
              ...prev,
              status: "submitted",
              submitted_at: res.submitted_at,
              is_locked: true,
            }
          : prev,
      );
      setNotice("Bracket submitted successfully. Picks are now locked.");
      await refreshLeaderboard(config.tournament_slug);
    } catch (e) {
      setError((e as Error).message || "Failed to submit bracket.");
    } finally {
      setSubmitting(false);
    }
  };

  const resetLocalBracket = () => {
    if (!entry || !canEdit) {
      return;
    }
    setPicks({});
    setError(null);
    setNotice("Bracket reset.");
  };

  const switchEmail = () => {
    void (async () => {
      try {
        await clearBracketSession();
      } catch {
        /* reset local view even on server error */
      }
      setEntry(null);
      setPicks({});
      setForm({
        name: "",
        email: "",
        location: "",
        timezone: detectBrowserTimeZone(),
      });
      lastSavedRef.current = "";
      setError(null);
      setNotice("Start a new bracket anytime.");
    })();
  };

  const getShareUrl = () =>
    typeof window === "undefined" ? "" : `${window.location.origin}/bracket`;
  const getShareText = () =>
    config
      ? `See the final ${config.tournament_name} bracket and standings on Matchday Huddle.`
      : "See the final bracket on Matchday Huddle.";

  const isLocalShareUrl = (url: string) => {
    try {
      return ["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname);
    } catch {
      return false;
    }
  };

  const copyShareLink = async () => {
    const url = getShareUrl();
    if (!url) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setShareNotice("Share link copied.");
    } catch {
      setShareNotice("Could not copy link. Please copy from the address bar.");
    }
  };

  const shareNatively = async () => {
    const url = getShareUrl();
    if (!url || !navigator.share) {
      await copyShareLink();
      return;
    }
    setIsSharing(true);
    try {
      await navigator.share({
        title: config?.tournament_name || "Matchday Huddle Bracket",
        text: getShareText(),
        url,
      });
      setShareNotice("Thanks for sharing.");
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setShareNotice("Share failed.");
      }
    } finally {
      setIsSharing(false);
    }
  };

  const openSocialShare = (platform: "x" | "facebook" | "whatsapp") => {
    const url = getShareUrl();
    if (!url || typeof window === "undefined") {
      return;
    }
    const text = getShareText();
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(text);
    if (platform === "facebook" && isLocalShareUrl(url)) {
      setShareNotice(
        "Facebook cannot reliably share localhost links. Use your live domain.",
      );
      return;
    }
    const socialUrl =
      platform === "x"
        ? `https://twitter.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`
        : platform === "facebook"
          ? `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}&quote=${encodedText}`
          : `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
    window.open(socialUrl, "_blank", "noopener,noreferrer");
    if (platform === "facebook") {
      setShareNotice("Facebook may ignore prefilled text and share URL only.");
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="h-28 panel-surface animate-pulse" />
      </div>
    );
  }

  if (!config) {
    return (
      <div className="max-w-3xl mx-auto panel-surface p-6">
        <h1 className="text-xl font-bold mb-2">Bracket unavailable</h1>
        <p className="text-slate-400 text-sm">
          Unable to load tournament configuration.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-380 mx-auto space-y-3">
      {/* Header */}
      <section className="panel-surface p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{config.tournament_name}</h1>
            <p className="text-slate-400 text-sm">
              {config.is_locked
                ? "Picks are closed. Final results and standings."
                : "Pick one winner per tie. Winners advance automatically."}
            </p>
          </div>
          {/* Share icons — always visible */}
          <div className="flex items-center gap-1">
            <InlineShareButton
              label={isSharing ? "Sharing…" : "Share"}
              onClick={shareNatively}
              disabled={isSharing}
              accent
            >
              <ShareGlyph />
            </InlineShareButton>
            <InlineShareButton label="Copy link" onClick={copyShareLink}>
              <LinkGlyph />
            </InlineShareButton>
            <InlineShareButton
              label="Share on X"
              onClick={() => openSocialShare("x")}
            >
              <XGlyph />
            </InlineShareButton>
            <InlineShareButton
              label="Facebook"
              onClick={() => openSocialShare("facebook")}
              brandColor="text-[#1877F2]"
            >
              <FacebookGlyph />
            </InlineShareButton>
            <InlineShareButton
              label="WhatsApp"
              onClick={() => openSocialShare("whatsapp")}
              brandColor="text-[#25D366]"
            >
              <WhatsAppGlyph />
            </InlineShareButton>
          </div>
        </div>
        {config.lock_at && (
          <p className="text-[11px] text-slate-400 mt-2">
            {config.is_locked ? "Picks closed" : "Lock deadline"}:{" "}
            {formatDateTimeInTimeZone(config.lock_at, form.timezone ?? null, {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}{" "}
            ({getTimeZoneShortLabel(form.timezone ?? null)})
          </p>
        )}
        {shareNotice && (
          <p className="mt-1.5 text-[10px] text-emerald-300">{shareNotice}</p>
        )}
      </section>

      {/* Onboarding or entry bar */}
      {!entry ? (
        !config.is_locked && (
          <BracketOnboarding
            submitting={submitting}
            onRegister={handleRegister}
          />
        )
      ) : (
        <section className="panel-surface p-3 text-sm">
          <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2 md:gap-3">
            <div className="flex items-center gap-3 text-slate-300">
              <span>
                Entry:{" "}
                <span className="text-white font-medium">
                  {displayEntryName}
                </span>
                {isGuestEntry && (
                  <span className="ml-2 text-xs text-slate-500">(guest)</span>
                )}
              </span>
              <span className="text-xs text-slate-500">
                {completedPicks}/{requiredPicks} picks ·{" "}
                {saving ? "Saving…" : "Saved"}
              </span>
            </div>
            <div className="flex flex-wrap md:flex-nowrap items-center gap-2">
              {canEdit && (
                <input
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="Nickname"
                  className="bg-slate-800 border border-slate-700 rounded-sm px-2.5 py-1.5 text-xs w-32 md:w-36"
                />
              )}
              {!config.is_locked && (
                <button
                  onClick={switchEmail}
                  className="px-3 py-1.5 text-xs rounded-sm bg-slate-700 hover:bg-slate-600 transition"
                >
                  Use Different Email
                </button>
              )}
              {canEdit && (
                <button
                  onClick={resetLocalBracket}
                  className="px-3 py-1.5 text-xs rounded-sm bg-slate-700 hover:bg-slate-600 transition"
                >
                  Reset Picks
                </button>
              )}
              <button
                onClick={handleSubmitBracket}
                disabled={
                  !canEdit || completedPicks < requiredPicks || submitting
                }
                className="px-3 py-1.5 text-xs rounded-sm bg-violet-600 hover:bg-violet-500 disabled:opacity-50 transition"
              >
                {entry.status === "submitted"
                  ? "Submitted"
                  : submitting
                    ? "Submitting..."
                    : "Submit Picks"}
              </button>
            </div>
          </div>
        </section>
      )}

      {visibleNotice && (
        <p className="text-xs text-emerald-300">{visibleNotice}</p>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}

      {/* Bracket board — full width */}
      <section className="panel-surface p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Bracket Board</h2>
          <p className="hidden md:block text-[11px] text-slate-400">
            Scroll horizontally to view all rounds.
          </p>
          <p className="md:hidden text-[11px] text-slate-400">
            Tap a round to view its matches.
          </p>
        </div>
        <BracketBoard
          config={config}
          picks={picks}
          officialResults={officialResults}
          canEdit={canEdit}
          onPick={handlePick}
        />
      </section>

      {/* Champion Pick Distribution — below bracket */}
      {leaderboardData && (
        <section className="panel-surface p-4 md:p-5">
          <h3 className="text-[15px] font-semibold leading-tight mb-3">
            Champion Pick Distribution
          </h3>
          {leaderboardData.champion_pick_distribution.length === 0 ? (
            <p className="text-xs text-slate-400">
              No submitted champion picks yet.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {leaderboardData.champion_pick_distribution.map((item) => (
                <div
                  key={item.team}
                  className="rounded-md bg-slate-900/60 border border-slate-700 p-2"
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span>{item.team}</span>
                    <span className="text-slate-400">
                      {item.count} ({item.percentage}%)
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-950/95 border border-slate-700/50 rounded-sm">
                    <div
                      className="h-1.5 bg-linear-to-r from-violet-500 to-fuchsia-400 rounded-sm"
                      style={{ width: `${item.percentage}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Community Pulse / Leaderboard */}
      <BracketLeaderboardPanel
        leaderboardData={leaderboardData}
        leaderboardLoading={leaderboardLoading}
        requiredPicks={requiredPicks}
        tournamentSlug={config.tournament_slug}
        onRefresh={() => refreshLeaderboard(config.tournament_slug)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers (pure functions, no hooks)
// ---------------------------------------------------------------------------

function isGuestEmailAddress(email: string | null | undefined): boolean {
  return Boolean(email?.toLowerCase().endsWith("@guest.matchdayhuddle.local"));
}

function displayParticipantName(name: string, email: string): string {
  const trimmed = name?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (!email) {
    return "Guest";
  }
  return email.split("@", 1)[0]?.trim() || "Guest";
}

// ---------------------------------------------------------------------------
// Share UI components
// ---------------------------------------------------------------------------

function InlineShareButton({
  label,
  onClick,
  disabled,
  children,
  accent = false,
  brandColor = "",
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  accent?: boolean;
  brandColor?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`group relative w-8 h-8 rounded-lg border transition flex items-center justify-center disabled:opacity-50 ${
        accent
          ? "bg-violet-600/25 border-violet-500/50 text-violet-300 hover:bg-violet-600/40"
          : `bg-white/4 border-white/10 hover:bg-white/10 hover:border-white/20 ${brandColor || "text-slate-300"}`
      }`}
    >
      <span className={brandColor && !accent ? brandColor : ""}>
        {children}
      </span>
      <span className="pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2 rounded-sm bg-slate-900 border border-slate-700 px-2 py-1 text-[10px] text-slate-200 whitespace-nowrap opacity-0 group-hover:opacity-100 transition z-10">
        {label}
      </span>
    </button>
  );
}

function ShareGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4 fill-none stroke-current"
      strokeWidth="1.8"
    >
      <path d="M15 8a3 3 0 1 0-2.82-4H12a3 3 0 0 0 .18 1.01L7.9 7.12A3 3 0 1 0 8 13l4.18 2.1A3 3 0 1 0 13.5 13.3L9.3 11.2a3.01 3.01 0 0 0 0-2.4l4.2-2.1A3 3 0 0 0 15 8Z" />
    </svg>
  );
}

function LinkGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4 fill-none stroke-current"
      strokeWidth="1.8"
    >
      <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.2" />
      <path d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 1 0 7.07 7.07L13.3 18.8" />
    </svg>
  );
}

function XGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
      <path d="M18.9 2.5h2.9l-6.4 7.3 7.5 11.7h-5.9l-4.6-7.1-6.2 7.1H3.3l6.9-7.9L3 2.5h6l4.2 6.6 5.7-6.6Zm-1 17.2h1.6L8.2 4.2H6.5l11.4 15.5Z" />
    </svg>
  );
}

function FacebookGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4 fill-current"
      aria-hidden="true"
    >
      <path d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.12 24v-8.44H7.08v-3.49h3.04V9.41c0-3.02 1.79-4.69 4.54-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.5 0-1.96.93-1.96 1.88v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" />
    </svg>
  );
}

function WhatsAppGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-4 h-4 fill-current"
      aria-hidden="true"
    >
      <path d="M20.52 3.48A11.82 11.82 0 0 0 12.12 0C5.56 0 .2 5.34.2 11.9c0 2.1.55 4.16 1.6 5.98L0 24l6.3-1.65a11.93 11.93 0 0 0 5.81 1.5h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.5-8.47Zm-8.4 18.34a9.9 9.9 0 0 1-5.05-1.39l-.36-.21-3.74.98 1-3.64-.24-.37A9.87 9.87 0 0 1 2.2 11.9C2.2 6.45 6.66 2 12.12 2a9.84 9.84 0 0 1 7.02 2.91 9.86 9.86 0 0 1 2.9 7 9.9 9.9 0 0 1-9.92 9.9Zm5.43-7.43c-.3-.16-1.78-.88-2.06-.98-.27-.1-.47-.16-.67.16-.2.3-.77.98-.95 1.18-.17.2-.34.23-.64.08-.3-.16-1.26-.47-2.4-1.5a8.97 8.97 0 0 1-1.67-2.07c-.18-.3-.02-.46.14-.62.14-.14.3-.35.46-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.08-.16-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.8.37-.27.3-1.05 1.02-1.05 2.5s1.08 2.9 1.24 3.1c.15.2 2.1 3.2 5.1 4.5.7.3 1.25.5 1.68.64.7.22 1.34.19 1.85.12.57-.08 1.78-.73 2.03-1.44.25-.7.25-1.31.18-1.44-.08-.13-.27-.2-.57-.36Z" />
    </svg>
  );
}
