"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { BracketView } from "@/app/bracket/BracketView";
import { NewsCard } from "@/components/NewsCard";
import { getNews } from "@/lib/api";
import {
  ALL_TIME_STATS,
  WC2026GroupMatch,
  WC2026_GROUPS,
  WC2026_GROUP_SCHEDULE,
  WC2026_KNOCKOUT_ROUNDS,
  WC2026_VENUES,
  WORLD_CUP_HISTORY,
  WorldCupEdition,
} from "@/lib/worldcupData";
import type { Article } from "@/types";

type Tab = "2026" | "bracket" | "history";

const ALL_GROUPS = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
] as const;

const CONF_DOT: Record<string, string> = {
  UEFA: "bg-blue-400",
  CONMEBOL: "bg-emerald-400",
  CONCACAF: "bg-red-400",
  CAF: "bg-amber-400",
  AFC: "bg-orange-400",
  OFC: "bg-violet-400",
};

const CONF_LABEL: Record<string, string> = {
  UEFA: "UEFA",
  CONMEBOL: "CONMEBOL",
  CONCACAF: "CONCACAF",
  CAF: "CAF",
  AFC: "AFC",
  OFC: "OFC",
};

const subscribeNever = () => () => {};
const readHashTab = (): Tab | null => {
  const hash = window.location.hash.replace("#", "");
  return hash === "bracket" || hash === "history" || hash === "2026"
    ? hash
    : null;
};

export default function WorldCupPage() {
  const [pickedTab, setTab] = useState<Tab | null>(null);
  // Hash deeplink: /worldcup#bracket lands on the bracket tab.
  const hashTab = useSyncExternalStore(subscribeNever, readHashTab, () => null);
  const tab = pickedTab ?? hashTab ?? "2026";
  const [venueOpen, setVenueOpen] = useState(false);

  const uniqueChampions = useMemo(
    () =>
      new Set(WORLD_CUP_HISTORY.map((e) => e.winner.replace("West ", ""))).size,
    [],
  );

  const [articles, setArticles] = useState<Article[] | null>(null);
  useEffect(() => {
    let canceled = false;
    getNews(20, "world_cup")
      .then((res) => {
        if (!canceled) {
          setArticles(res.articles);
        }
      })
      .catch(() => {
        if (!canceled) {
          setArticles([]);
        }
      });
    return () => {
      canceled = true;
    };
  }, []);

  return (
    <div className="max-w-360 mx-auto space-y-6">
      <h1 className="sr-only">FIFA World Cup</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-amber-400/25 bg-amber-400/8 px-4 py-3 text-sm">
        <span className="text-base">🏆</span>
        <span className="font-semibold text-amber-200">
          Tournament complete.
        </span>
        <span className="text-slate-400">
          This hub is now archived; picks and standings are final.
        </span>
      </div>
      <div className="relative overflow-hidden rounded-[28px] border border-white/10 bg-[linear-gradient(135deg,rgba(16,185,129,0.14),rgba(15,23,42,0.94)_35%,rgba(239,68,68,0.12)_72%,rgba(245,158,11,0.16))] shadow-[0_24px_80px_rgba(2,6,23,0.5)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(255,255,255,0.12),transparent_34%),radial-gradient(circle_at_80%_20%,rgba(251,191,36,0.16),transparent_28%),radial-gradient(circle_at_50%_120%,rgba(59,130,246,0.12),transparent_35%)]" />
        <div className="absolute inset-y-0 right-0 hidden w-[34%] bg-[linear-gradient(180deg,transparent,rgba(255,255,255,0.04),transparent)] sm:block" />
        <div className="relative flex flex-col gap-6 px-6 py-7 sm:px-8 lg:flex-row lg:items-center lg:gap-10 lg:px-10 lg:py-8">
          <div className="lg:flex-1">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.28em] text-slate-300">
              <span>FIFA World Cup Hub</span>
              <span className="h-1 w-1 rounded-full bg-emerald-300" />
              <span>1930-2026</span>
            </div>
            {tab === "2026" && (
              <div className="mb-3 flex items-center gap-3 text-3xl">
                <span>🏆</span>
                <span>🇺🇸</span>
                <span>🇨🇦</span>
                <span>🇲🇽</span>
              </div>
            )}
            <h1 className="max-w-2xl text-2xl font-black tracking-tight text-white sm:text-3xl">
              {tab === "2026"
                ? "Spain win the first 48-team World Cup."
                : "From Montevideo to MetLife. Every World Cup champion since 1930."}
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300">
              {tab === "2026"
                ? "Ferran Torres scored the only goal of the final in the 106th minute at MetLife Stadium on July 19."
                : tab === "bracket"
                  ? "The 31-match knockout bracket, Round of 32 through the Final. Picks are closed and the final standings are locked."
                  : `${WORLD_CUP_HISTORY.length} editions of history, drama, and golden boots, from Uruguay 1930 to Spain's 2026 triumph in North America.`}
            </p>
          </div>
          <div className="w-full lg:w-[420px] lg:shrink-0">
            <div className="mb-3 inline-flex w-full rounded-full border border-white/10 bg-slate-950/40 p-1">
              {(["2026", "bracket", "history"] as Tab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition ${
                    tab === t
                      ? "bg-white text-slate-950 shadow-[0_10px_30px_rgba(255,255,255,0.16)]"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  {t === "2026"
                    ? "2026 Hub"
                    : t === "bracket"
                      ? "Bracket"
                      : "History"}
                </button>
              ))}
            </div>
            {tab === "2026" ? (
              <div className="grid grid-cols-2 gap-2 text-center text-[11px] sm:grid-cols-4">
                <QuickTopline
                  label="Champion"
                  value="🇪🇸"
                  tone="text-amber-300"
                />
                <QuickTopline
                  label="Teams"
                  value="48"
                  tone="text-emerald-300"
                />
                <button
                  onClick={() => setVenueOpen((v) => !v)}
                  className={`rounded-2xl border px-3 py-2 text-center transition ${
                    venueOpen
                      ? "border-sky-400/40 bg-sky-400/10 shadow-[0_0_20px_rgba(56,189,248,0.12)]"
                      : "border-white/10 bg-white/4 hover:border-white/20"
                  }`}
                >
                  <div className="text-lg font-black text-sky-300">16</div>
                  <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
                    Venues {venueOpen ? "▲" : "▼"}
                  </div>
                </button>
                <QuickTopline
                  label="Matches"
                  value="104"
                  tone="text-rose-300"
                />
              </div>
            ) : tab === "bracket" ? (
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <QuickTopline
                  label="Champion"
                  value="🇪🇸"
                  tone="text-amber-300"
                />
                <QuickTopline
                  label="Matches"
                  value="31"
                  tone="text-emerald-300"
                />
                <QuickTopline
                  label="Status"
                  value="Final"
                  tone="text-rose-300"
                />
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <QuickTopline
                  label="Editions"
                  value={String(WORLD_CUP_HISTORY.length)}
                  tone="text-amber-300"
                />
                <QuickTopline
                  label="Champions"
                  value={String(uniqueChampions)}
                  tone="text-emerald-300"
                />
                <QuickTopline
                  label="Top Scorer"
                  value={String(ALL_TIME_STATS.allTimeTopScorer.goals)}
                  tone="text-sky-300"
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {tab === "2026" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <HeroInset
            eyebrow="Final"
            title="🇪🇸 Spain 1–0 Argentina 🇦🇷"
            detail="After extra time · 80,663 attendance"
          />
          <HeroInset
            eyebrow="Golden Boot"
            title="🇫🇷 Kylian Mbappé"
            detail="10 goals"
          />
          <HeroInset
            eyebrow="Golden Ball"
            title="🇪🇸 Rodri"
            detail="Best player of the tournament"
          />
        </div>
      )}

      {tab === "history" ? (
        <HistoryTab />
      ) : tab === "bracket" ? (
        <BracketView />
      ) : (
        <Tab2026 venueOpen={venueOpen} setVenueOpen={setVenueOpen} />
      )}

      {tab !== "bracket" && (
        <NewsCard
          articles={articles ?? []}
          loading={articles === null}
          title="Latest World Cup news"
        />
      )}
    </div>
  );
}

function QuickTopline({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4 px-3 py-2">
      <div className={`text-lg font-black ${tone}`} suppressHydrationWarning>
        {value}
      </div>
      <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
        {label}
      </div>
    </div>
  );
}

function HistoryTab() {
  const [selected, setSelected] = useState<WorldCupEdition>(
    WORLD_CUP_HISTORY[WORLD_CUP_HISTORY.length - 1],
  );

  return (
    <div className="space-y-6">
      <AllTimeStats />
      <HallOfChampions selected={selected} onSelect={setSelected} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="flex h-full flex-col lg:col-span-2">
          <TournamentDetail edition={selected} />
        </div>
        <TitlesLeaderboard />
      </div>
      <HistorySidePanel />
    </div>
  );
}

function AllTimeStats() {
  const s = ALL_TIME_STATS;
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <BigStatCard
        flag={s.mostTitles[0].flag}
        label="Most Titles"
        value={String(s.mostTitles[0].titles)}
        sub={s.mostTitles[0].country}
        accent="from-amber-500/24 to-transparent"
        numColor="text-amber-300"
      />
      <BigStatCard
        flag={s.allTimeTopScorer.flag}
        label="All-Time Top Scorer"
        value={String(s.allTimeTopScorer.goals)}
        sub={s.allTimeTopScorer.player}
        accent="from-emerald-500/24 to-transparent"
        numColor="text-emerald-300"
      />
      <BigStatCard
        flag={s.mostFinals.flag}
        label="Most Finals"
        value={String(s.mostFinals.count)}
        sub={s.mostFinals.country}
        accent="from-sky-500/24 to-transparent"
        numColor="text-sky-300"
      />
      <BigStatCard
        flag="⚽"
        label="Highest-Scoring Final"
        value={String(s.highestScoringFinal.totalGoals)}
        sub={`${s.highestScoringFinal.year} · ${s.highestScoringFinal.teams}`}
        accent="from-rose-500/24 to-transparent"
        numColor="text-rose-300"
      />
    </div>
  );
}

function BigStatCard({
  flag,
  label,
  value,
  sub,
  accent,
  numColor,
}: {
  flag: string;
  label: string;
  value: string;
  sub: string;
  accent: string;
  numColor: string;
}) {
  return (
    <div className="panel-surface relative overflow-hidden p-5">
      <div
        className={`absolute inset-0 bg-linear-to-br ${accent} pointer-events-none`}
      />
      <div className="relative">
        <div className="mb-1.5 text-lg">{flag}</div>
        <div className={`mb-0.5 text-2xl font-bold ${numColor}`}>{value}</div>
        <div className="mb-0.5 text-[10px] uppercase tracking-[0.18em] text-slate-500">
          {label}
        </div>
        <div className="truncate text-xs font-medium text-slate-300">{sub}</div>
      </div>
    </div>
  );
}

function HallOfChampions({
  selected,
  onSelect,
}: {
  selected: WorldCupEdition;
  onSelect: (e: WorldCupEdition) => void;
}) {
  return (
    <div>
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
        All Tournaments
      </h2>
      <div className="scrollbar-thin flex gap-2 overflow-x-auto pb-2">
        {[...WORLD_CUP_HISTORY].reverse().map((edition) => {
          const isSelected = selected.year === edition.year;
          return (
            <button
              key={edition.year}
              onClick={() => onSelect(edition)}
              className={`shrink-0 rounded-2xl border px-4 py-3 transition-all ${
                isSelected
                  ? "scale-[1.03] border-amber-300/40 bg-amber-400/10 shadow-[0_16px_36px_rgba(251,191,36,0.12)]"
                  : "border-white/5 bg-slate-800/50 hover:border-white/10 hover:bg-slate-800/80"
              }`}
            >
              <div className="flex flex-col items-center gap-1">
                <span className="text-lg">{edition.winnerFlag}</span>
                <span
                  className={`text-xs font-bold ${isSelected ? "text-amber-200" : "text-slate-300"}`}
                >
                  {edition.year}
                </span>
                <span className="max-w-[70px] truncate text-[10px] text-slate-500">
                  {edition.winner.replace("West ", "")}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TournamentDetail({ edition }: { edition: WorldCupEdition }) {
  const scoreLabel = edition.penalties
    ? `${edition.finalScore} AET · ${edition.penalties} pens`
    : edition.extraTime
      ? `${edition.finalScore} AET`
      : edition.finalScore;

  const winnerGoals = edition.finalGoals.filter((g) => g.team === "winner");
  const runnerUpGoals = edition.finalGoals.filter((g) => g.team === "runnerUp");

  return (
    <div className="panel-surface flex h-full flex-col overflow-hidden">
      <div className="relative bg-linear-to-r from-amber-500/12 via-slate-900/50 to-sky-500/10 px-6 py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="mb-0.5 text-xs uppercase tracking-[0.18em] text-slate-400">
              {edition.hostFlag} {edition.host} · {edition.year}
            </div>
            <h2 className="text-xl font-bold text-white">World Cup Final</h2>
          </div>
          <div className="text-right text-[10px] leading-relaxed text-slate-500">
            <div>{edition.stadium}</div>
            <div>{edition.attendance.toLocaleString()} attendance</div>
            <div>
              {edition.teams} teams · {edition.totalGoals} goals
            </div>
          </div>
        </div>
      </div>

      <div className="px-6 py-6">
        <div className="mb-5 flex items-center justify-between gap-4">
          <div className="flex flex-1 flex-col items-center gap-2">
            <span className="text-3xl">{edition.winnerFlag}</span>
            <span className="text-center text-sm font-bold text-white">
              {edition.winner}
            </span>
            <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
              Champion
            </span>
          </div>
          <div className="shrink-0 text-center">
            <div className="min-w-[90px] rounded-2xl border border-white/10 bg-slate-700/60 px-3 py-2 text-lg font-bold text-white">
              {scoreLabel}
            </div>
            <div className="mt-1.5 text-[10px] uppercase tracking-wide text-slate-500">
              Final score
            </div>
          </div>
          <div className="flex flex-1 flex-col items-center gap-2">
            <span className="text-3xl">{edition.runnerUpFlag}</span>
            <span className="text-center text-sm font-bold text-white">
              {edition.runnerUp}
            </span>
            <span className="rounded-full border border-white/5 bg-slate-700/40 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
              Runner-up
            </span>
          </div>
        </div>

        {edition.finalGoals.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 rounded-xl border border-white/5 bg-slate-800/40 p-4 text-xs">
            <div className="space-y-1.5">
              {winnerGoals.map((g, i) => (
                <div
                  key={i}
                  className="flex items-center justify-end gap-1.5 text-slate-300"
                >
                  <span className="text-slate-400">{g.minute}</span>
                  <span className="font-medium">{g.player}</span>
                  {g.type === "pen" && (
                    <span className="text-[9px] text-slate-500">(P)</span>
                  )}
                  {g.type === "og" && (
                    <span className="text-[9px] text-red-400">(OG)</span>
                  )}
                  {g.type === "aet" && (
                    <span className="text-[9px] text-amber-400">(AET)</span>
                  )}
                  <span>⚽</span>
                </div>
              ))}
            </div>
            <div className="space-y-1.5">
              {runnerUpGoals.map((g, i) => (
                <div
                  key={i}
                  className="flex items-center gap-1.5 text-slate-300"
                >
                  <span>⚽</span>
                  {g.type === "pen" && (
                    <span className="text-[9px] text-slate-500">(P)</span>
                  )}
                  {g.type === "og" && (
                    <span className="text-[9px] text-red-400">(OG)</span>
                  )}
                  {g.type === "aet" && (
                    <span className="text-[9px] text-amber-400">(AET)</span>
                  )}
                  <span className="font-medium">{g.player}</span>
                  <span className="text-slate-400">{g.minute}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-white/5 bg-slate-800/30 py-3 text-center text-xs text-slate-500">
            No goals in 120 minutes. The title was decided on penalties.
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 border-t border-white/10 px-6 py-5 sm:grid-cols-4">
        <Award
          icon="👟"
          label="Golden Boot"
          name={edition.goldenBoot.player}
          sub={`${edition.goldenBoot.flag} ${edition.goldenBoot.goals} goals`}
        />
        {edition.goldenBall ? (
          <Award
            icon="🏅"
            label="Golden Ball"
            name={edition.goldenBall.player}
            sub={`${edition.goldenBall.flag} ${edition.goldenBall.country}`}
          />
        ) : (
          <Award icon="🏅" label="Golden Ball" name="—" sub="Not awarded" />
        )}
        <Award
          icon="🌍"
          label="Host Nation"
          name={edition.host}
          sub={edition.hostFlag}
        />
        <Award
          icon="⚽"
          label="Tournament Goals"
          name={String(edition.totalGoals)}
          sub={`${edition.teams} teams`}
        />
      </div>
    </div>
  );
}

function Award({
  icon,
  label,
  name,
  sub,
}: {
  icon: string;
  label: string;
  name: string;
  sub: string;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1 text-[10px] uppercase tracking-[0.18em] text-slate-500">
        <span>{icon}</span> {label}
      </div>
      <div className="text-sm font-semibold text-white">{name}</div>
      <div className="mt-0.5 text-xs text-slate-400">{sub}</div>
    </div>
  );
}

function TitlesLeaderboard() {
  return (
    <div className="panel-surface flex h-full flex-col p-5">
      <h2 className="mb-4 text-sm font-semibold text-white">Most Titles</h2>
      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto">
        {ALL_TIME_STATS.mostTitles.map((entry, idx) => (
          <div key={entry.country} className="flex items-center gap-3 py-1.5">
            <div
              className={`w-5 text-center text-sm font-black ${idx === 0 ? "text-amber-400" : idx === 1 ? "text-slate-300" : idx === 2 ? "text-amber-700" : "text-slate-600"}`}
            >
              {idx + 1}
            </div>
            <div className="text-base">{entry.flag}</div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-white">
                {entry.country}
              </div>
              <div className="text-[10px] text-slate-500">
                {entry.years.join(" · ")}
              </div>
            </div>
            <div
              className={`text-sm font-bold ${idx === 0 ? "text-amber-400" : "text-slate-400"}`}
            >
              {entry.titles}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HistorySidePanel() {
  return (
    <div className="panel-surface p-5">
      <h2 className="mb-4 text-sm font-semibold text-white">Era Notes</h2>
      <div className="grid gap-4 text-xs text-slate-300 sm:grid-cols-2 lg:grid-cols-4">
        <EraNote
          year="1930"
          title="Tournament begins"
          body="Uruguay hosted the inaugural edition with 13 teams and no qualification playoffs for many entrants."
        />
        <EraNote
          year="1950"
          title="The Maracanazo"
          body="Uruguay stunned Brazil in Rio in the decisive final-stage match that became one of football's defining shocks."
        />
        <EraNote
          year="1998"
          title="32-team era"
          body="France 1998 expanded the format to 32 teams and set the structure the sport used for seven tournaments."
        />
        <EraNote
          year="2026"
          title="48-team expansion"
          body="North America staged the first 48-team World Cup: a new Round of 32, 104 matches, and Spain crowned after a 1–0 extra-time win over Argentina."
        />
      </div>
    </div>
  );
}

function EraNote({
  year,
  title,
  body,
}: {
  year: string;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4 p-4">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
        {year}
      </div>
      <div className="mb-1 text-sm font-semibold text-white">{title}</div>
      <p className="leading-5 text-slate-400">{body}</p>
    </div>
  );
}

function formatTimeET(t: string): string {
  const [h, m] = t.split(":").map(Number);
  if (h === 0 && m === 0) {
    return "12:00 AM ET";
  }
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix} ET`;
}

function formatDate(d: string): string {
  const [year, mm, dd] = d.split("-").map(Number);
  return new Date(year, mm - 1, dd).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function getTeamMeta(teamName: string) {
  for (const group of WC2026_GROUPS) {
    const team = group.teams.find(
      (entry) =>
        entry.name === teamName ||
        normalizeTeamName(entry.name) === normalizeTeamName(teamName),
    );
    if (team) {
      return team;
    }
  }
  return null;
}

function normalizeTeamName(name: string) {
  return name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
}

// Display shortenings for tight 2-col cells. Only names that don't fit get an entry.
const TEAM_SHORT: Record<string, string> = {
  "Korea Republic": "S. Korea",
  "South Korea": "S. Korea",
  "South Africa": "S. Africa",
  "New Zealand": "N. Zealand",
  "Saudi Arabia": "Saudi",
  Switzerland: "Switz.",
  "Bosnia & Herz.": "Bosnia",
  "Cape Verde": "C. Verde",
  "Ivory Coast": "Ivory C.",
  Netherlands: "Netherlands",
};

function shortTeam(name: string): string {
  return TEAM_SHORT[name] ?? name;
}

function Tab2026({
  venueOpen,
  setVenueOpen: _setVenueOpen,
}: {
  venueOpen: boolean;
  setVenueOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const [venueCountry, setVenueCountry] = useState<
    "all" | "USA" | "Mexico" | "Canada"
  >("all");
  const [scheduleView, setScheduleView] = useState<"group" | "knockout">(
    "group",
  );
  const [scheduleGroup, setScheduleGroup] = useState<string>("all");
  const [scheduleMatchday, setScheduleMatchday] = useState<number | "all">(
    "all",
  );
  const [selectedGroup, setSelectedGroup] = useState<string>("A");

  const filteredVenues =
    venueCountry === "all"
      ? WC2026_VENUES
      : WC2026_VENUES.filter((v) => v.country === venueCountry);

  const confederationCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const group of WC2026_GROUPS) {
      for (const team of group.teams) {
        counts[team.confederation] = (counts[team.confederation] || 0) + 1;
      }
    }
    return counts;
  }, []);

  const selectedGroupData = useMemo(
    () =>
      WC2026_GROUPS.find((group) => group.id === selectedGroup) ??
      WC2026_GROUPS[0],
    [selectedGroup],
  );

  const selectedGroupMatches = useMemo(
    () =>
      WC2026_GROUP_SCHEDULE.filter(
        (match) => match.group === selectedGroupData.id,
      ),
    [selectedGroupData.id],
  );

  const filteredGroupSchedule = useMemo(
    () =>
      WC2026_GROUP_SCHEDULE.filter((match) => {
        if (scheduleGroup !== "all" && match.group !== scheduleGroup) {
          return false;
        }
        if (scheduleMatchday !== "all" && match.matchday !== scheduleMatchday) {
          return false;
        }
        return true;
      }),
    [scheduleGroup, scheduleMatchday],
  );

  const venueStats = useMemo(() => {
    const byCountry = {
      USA: WC2026_VENUES.filter((venue) => venue.country === "USA").length,
      Mexico: WC2026_VENUES.filter((venue) => venue.country === "Mexico")
        .length,
      Canada: WC2026_VENUES.filter((venue) => venue.country === "Canada")
        .length,
    };
    const biggest = [...WC2026_VENUES].sort(
      (a, b) => b.capacity - a.capacity,
    )[0];
    const finalVenue = WC2026_VENUES.find((venue) => venue.isFinal);
    return { byCountry, biggest, finalVenue };
  }, []);

  return (
    <div className="space-y-8">
      {venueOpen && (
        <div className="panel-surface p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <SectionHeading
              title="Venue Atlas"
              subtitle="All 16 stadiums across three host nations."
            />
            <div className="inline-flex rounded-full border border-white/10 bg-slate-950/40 p-1">
              {(["all", "USA", "Mexico", "Canada"] as const).map((country) => (
                <button
                  key={country}
                  onClick={() => setVenueCountry(country)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    venueCountry === country
                      ? "bg-white text-slate-950"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  {country === "all" ? "All 16" : country}
                </button>
              ))}
            </div>
          </div>
          <div className="mb-5 grid grid-cols-3 gap-4">
            <MiniStat label="USA" value={String(venueStats.byCountry.USA)} />
            <MiniStat
              label="Mexico"
              value={String(venueStats.byCountry.Mexico)}
            />
            <MiniStat
              label="Canada"
              value={String(venueStats.byCountry.Canada)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {filteredVenues.map((venue) => (
              <div
                key={venue.name}
                className={`relative flex flex-col gap-3 rounded-2xl border p-4 transition ${
                  venue.isFinal
                    ? "border-amber-400/30 bg-amber-400/8 shadow-[0_20px_40px_rgba(245,158,11,0.10)]"
                    : "border-white/10 bg-white/4 hover:border-white/20"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="text-lg">{venue.countryFlag}</span>
                  {venue.isFinal && (
                    <span className="rounded-full border border-amber-400/30 bg-amber-500/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-200">
                      Final
                    </span>
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    {venue.name}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {venue.city}, {venue.state}
                  </p>
                </div>
                <div>
                  <div className="h-1.5 rounded-full bg-slate-800">
                    <div
                      className="h-1.5 rounded-full bg-linear-to-r from-sky-400 to-emerald-400"
                      style={{
                        width: `${(venue.capacity / venueStats.biggest.capacity) * 100}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    {venue.capacity.toLocaleString()} capacity
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <section className="panel-surface p-6">
        <SectionHeading
          title="Key Dates"
          subtitle="From Mexico City kickoff to the MetLife final."
        />
        <div className="mt-5 grid gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
          <TimelinePill
            label="Kickoff"
            date="Jun 11"
            detail="Mexico vs South Africa"
          />
          <TimelinePill
            label="Group Finale"
            date="Jun 27"
            detail="Last group-stage matches"
          />
          <TimelinePill
            label="Round of 32"
            date="Jun 28-Jul 3"
            detail="16 knockout ties begin"
          />
          <TimelinePill
            label="Semi-finals"
            date="Jul 14-15"
            detail="Arlington and East Rutherford"
          />
          <TimelinePill label="Final" date="Jul 19" detail="MetLife Stadium" />
        </div>
      </section>

      <section className="panel-surface p-6">
        <SectionHeading
          title="Confederation Mix"
          subtitle="48 spots across 6 federations."
        />
        <div className="mt-5 grid gap-x-8 gap-y-3 md:grid-cols-2">
          {Object.entries(confederationCounts).map(([conf, count]) => (
            <div key={conf} className="flex items-center gap-3">
              <span className="flex w-24 shrink-0 items-center gap-2 text-xs text-slate-300">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${CONF_DOT[conf] ?? "bg-slate-600"}`}
                />
                {CONF_LABEL[conf]}
              </span>
              <div className="h-1.5 flex-1 rounded-full bg-slate-800">
                <div
                  className={`h-1.5 rounded-full ${CONF_DOT[conf] ?? "bg-slate-600"}`}
                  style={{ width: `${(count / 48) * 100}%` }}
                />
              </div>
              <span className="w-5 text-right text-xs font-semibold text-white">
                {count}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-2 xl:items-stretch">
        <div className="panel-surface p-6">
          <SectionHeading
            title="Group Explorer"
            subtitle="Click any group to see its teams and fixtures."
          />
          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
            {WC2026_GROUPS.map((group) => {
              const isSelected = group.id === selectedGroupData.id;
              return (
                <button
                  key={group.id}
                  onClick={() => setSelectedGroup(group.id)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? "border-emerald-300/40 bg-emerald-400/10 shadow-[0_18px_38px_rgba(16,185,129,0.12)]"
                      : "border-white/10 bg-white/3 hover:border-white/20 hover:bg-white/5"
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-[0.18em] text-slate-500">
                      Group
                    </span>
                    <span
                      className={`text-base font-bold ${isSelected ? "text-emerald-200" : "text-white"}`}
                    >
                      {group.id}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {group.teams.map((team) => (
                      <div
                        key={team.name}
                        className="flex items-center gap-2 text-xs text-slate-300"
                      >
                        <span>{team.flag}</span>
                        <span className="truncate">{team.name}</span>
                      </div>
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="panel-surface flex h-full flex-col p-6">
          <div className="flex items-center justify-between gap-3">
            <SectionHeading
              title={`Group ${selectedGroupData.id}`}
              subtitle="Teams and all six group-stage matches."
            />
            <div className="rounded-full border border-white/10 bg-white/4 px-3 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-400">
              6 matches
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {selectedGroupData.teams.map((team) => (
              <div
                key={team.name}
                className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/4 px-2.5 py-1.5"
              >
                <span className="shrink-0 text-sm">{team.flag}</span>
                <span className="truncate text-xs font-semibold text-white">
                  {team.name}
                </span>
              </div>
            ))}
          </div>
          <div className="mb-3 mt-5 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Group schedule
          </div>
          <div className="grid flex-1 auto-rows-fr grid-cols-1 gap-2 sm:grid-cols-2">
            {selectedGroupMatches.map((match) => (
              <GroupMatchCard
                key={`${match.group}-${match.home}-${match.away}-${match.date}`}
                match={match}
              />
            ))}
          </div>
        </div>
      </section>

      <div className="panel-surface p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <SectionHeading
            title="Schedule Center"
            subtitle="Full match calendar with group and round filters."
          />
          <div className="inline-flex rounded-full border border-white/10 bg-slate-950/40 p-1">
            {(["group", "knockout"] as const).map((view) => (
              <button
                key={view}
                onClick={() => setScheduleView(view)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  scheduleView === view
                    ? "bg-white text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {view === "group" ? "Group Stage" : "Knockout"}
              </button>
            ))}
          </div>
        </div>

        {scheduleView === "group" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Group"
                value={scheduleGroup}
                onChange={(e) => setScheduleGroup(e.target.value)}
                className="rounded-full border border-white/10 bg-white/4 px-3 py-2 text-xs text-slate-200 outline-hidden"
              >
                <option value="all">All groups</option>
                {ALL_GROUPS.map((group) => (
                  <option key={group} value={group}>
                    Group {group}
                  </option>
                ))}
              </select>
              <select
                aria-label="Matchday"
                value={scheduleMatchday}
                onChange={(e) =>
                  setScheduleMatchday(
                    e.target.value === "all" ? "all" : Number(e.target.value),
                  )
                }
                className="rounded-full border border-white/10 bg-white/4 px-3 py-2 text-xs text-slate-200 outline-hidden"
              >
                <option value="all">All matchdays</option>
                <option value="1">Matchday 1</option>
                <option value="2">Matchday 2</option>
                <option value="3">Matchday 3</option>
              </select>
              <div className="rounded-full border border-white/10 bg-white/3 px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-slate-400">
                {filteredGroupSchedule.length} matches
              </div>
            </div>
            <div className="scrollbar-thin max-h-[480px] overflow-y-auto pr-1">
              <ScheduleList matches={filteredGroupSchedule} />
            </div>
          </div>
        ) : (
          <div className="scrollbar-thin max-h-[480px] overflow-y-auto pr-1">
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {WC2026_KNOCKOUT_ROUNDS.map((round) => (
                <div
                  key={round.round}
                  className="rounded-2xl border border-white/10 bg-white/4 p-4"
                >
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {round.label}
                      </div>
                      <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">
                        {round.dateRange}
                      </div>
                    </div>
                    <div className="rounded-full border border-white/10 bg-white/4 px-2 py-1 text-[10px] uppercase tracking-[0.16em] text-slate-400">
                      {round.matches.length} matches
                    </div>
                  </div>
                  <div className="space-y-2">
                    {round.matches.map((match, idx) => (
                      <div
                        key={`${round.round}-${idx}`}
                        className="rounded-xl bg-slate-900/40 px-3 py-2 text-xs"
                      >
                        <div className="font-semibold text-white">
                          {formatDate(match.date)} ·{" "}
                          {formatTimeET(match.timeET)}
                        </div>
                        <div className="mt-1 text-slate-400">{match.venue}</div>
                        <div className="text-[11px] text-slate-500">
                          {match.city}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="panel-surface p-6">
        <SectionHeading
          title="Knockout Roadmap"
          subtitle="32 teams entered; Spain were crowned at MetLife on July 19."
        />
        <div className="mt-5 overflow-x-auto pb-1">
          <div className="flex items-stretch min-w-[580px]">
            {WC2026_KNOCKOUT_ROUNDS.filter((r) => r.round !== "3rd").map(
              (round, i, arr) => {
                const isFinal = round.round === "Final";
                const teamsIn = round.matches.length * 2;
                return (
                  <div
                    key={round.round}
                    className="flex items-stretch flex-1 min-w-0"
                  >
                    <div
                      className={`flex flex-col flex-1 rounded-2xl border px-4 py-4 min-w-0 ${isFinal ? "border-amber-400/30 bg-amber-400/6" : "border-white/10 bg-white/4"}`}
                    >
                      <div
                        className={`text-[9px] font-black uppercase tracking-[0.15em] mb-2 ${isFinal ? "text-amber-400" : "text-slate-600"}`}
                      >
                        {round.round}
                      </div>
                      <div
                        className={`text-sm font-bold leading-tight ${isFinal ? "text-amber-200" : "text-white"}`}
                      >
                        {round.label}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {round.dateRange}
                      </div>
                      <div className="mt-auto pt-3 flex items-baseline gap-1.5">
                        <span
                          className={`text-xl font-black ${isFinal ? "text-amber-300" : "text-emerald-400"}`}
                        >
                          {teamsIn}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          teams
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-600 mt-0.5">
                        {round.matches.length}{" "}
                        {round.matches.length === 1 ? "match" : "matches"}
                      </div>
                    </div>
                    {i < arr.length - 1 && (
                      <div className="flex items-center px-1.5 text-slate-700 shrink-0">
                        <svg
                          className="w-3.5 h-3.5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M9 5l7 7-7 7"
                          />
                        </svg>
                      </div>
                    )}
                  </div>
                );
              },
            )}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-white/5 bg-white/2 px-4 py-2.5">
          <span className="text-[9px] font-black uppercase tracking-[0.15em] text-slate-600 shrink-0">
            3rd Place
          </span>
          <span className="text-xs text-slate-500">
            July 18 · Hard Rock Stadium, Miami Gardens
          </span>
        </div>
      </div>
    </div>
  );
}

function HeroInset({
  eyebrow,
  title,
  detail,
}: {
  eyebrow: string;
  title: string;
  detail: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4 p-4">
      <div className="mb-1 text-[10px] uppercase tracking-[0.18em] text-slate-500">
        {eyebrow}
      </div>
      <div className="text-sm font-semibold text-white">{title}</div>
      <div className="mt-1 text-xs leading-5 text-slate-400">{detail}</div>
    </div>
  );
}

function SectionHeading({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <div>
      <h2 className="text-base font-semibold text-white">{title}</h2>
      <p className="mt-1 text-xs text-slate-400">{subtitle}</p>
    </div>
  );
}

function TimelinePill({
  label,
  date,
  detail,
}: {
  label: string;
  date: string;
  detail: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4 p-4">
      <div className="mb-1 text-[10px] uppercase tracking-[0.18em] text-slate-500">
        {label}
      </div>
      <div className="text-lg font-black text-white">{date}</div>
      <div className="mt-1 text-xs text-slate-400">{detail}</div>
    </div>
  );
}

function GroupMatchCard({ match }: { match: WC2026GroupMatch }) {
  const homeMeta = getTeamMeta(match.home);
  const awayMeta = getTeamMeta(match.away);
  return (
    <div className="flex h-full flex-col rounded-2xl border border-white/10 bg-white/4 px-4 py-3">
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className="rounded-full border border-white/10 bg-white/3 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-slate-500">
          MD {match.matchday}
        </span>
        <span className="text-[11px] text-slate-500">
          {formatDate(match.date)}
        </span>
      </div>
      <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
        <span className="shrink-0">{homeMeta?.flag ?? "🏳️"}</span>
        <span className="truncate">{shortTeam(match.home)}</span>
        <span className="shrink-0 text-[10px] font-bold text-slate-600">
          VS
        </span>
        <span className="truncate">{shortTeam(match.away)}</span>
        <span className="shrink-0">{awayMeta?.flag ?? "🏳️"}</span>
      </div>
      <div className="mt-auto pt-1.5 text-xs text-slate-400">
        {formatTimeET(match.timeET)}
      </div>
      <div className="truncate text-[11px] text-slate-500">
        {match.venue} · {match.city}
      </div>
    </div>
  );
}

function ScheduleList({ matches }: { matches: WC2026GroupMatch[] }) {
  // Group by date
  const byDate: Record<string, WC2026GroupMatch[]> = {};
  for (const m of matches) {
    if (!byDate[m.date]) {
      byDate[m.date] = [];
    }
    byDate[m.date].push(m);
  }

  if (matches.length === 0) {
    return (
      <p className="py-8 text-center text-xs text-slate-500">
        No matches for this filter.
      </p>
    );
  }

  const dateEntries = Object.entries(byDate);
  const mid = Math.ceil(dateEntries.length / 2);
  const left = dateEntries.slice(0, mid);
  const right = dateEntries.slice(mid);

  function DateGroup({
    date,
    dayMatches,
  }: {
    date: string;
    dayMatches: WC2026GroupMatch[];
  }) {
    return (
      <div>
        <div className="mb-1.5 flex items-center gap-3">
          <span className="text-[11px] font-semibold text-slate-400">
            {formatDate(date)}
          </span>
          <div className="h-px flex-1 bg-white/8" />
        </div>
        <div className="space-y-1">
          {dayMatches.map((match) => (
            <ScheduleMatchRow
              key={`${match.group}-${match.home}-${match.away}`}
              match={match}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
      <div className="space-y-4">
        {left.map(([date, dayMatches]) => (
          <DateGroup key={date} date={date} dayMatches={dayMatches} />
        ))}
      </div>
      <div className="space-y-4">
        {right.map(([date, dayMatches]) => (
          <DateGroup key={date} date={date} dayMatches={dayMatches} />
        ))}
      </div>
    </div>
  );
}

function ScheduleMatchRow({ match }: { match: WC2026GroupMatch }) {
  const homeMeta = getTeamMeta(match.home);
  const awayMeta = getTeamMeta(match.away);

  return (
    <div className="grid grid-cols-[56px_1fr_auto_1fr_auto] items-center gap-3 rounded-xl bg-white/3 px-3 py-2.5 hover:bg-white/6 transition">
      {/* Time */}
      <span className="text-[11px] font-medium text-slate-400 tabular-nums">
        {formatTimeET(match.timeET)}
      </span>

      {/* Home */}
      <span className="flex items-center justify-end gap-1.5 truncate text-xs font-medium text-white">
        <span className="truncate">{match.home}</span>
        <span className="shrink-0">{homeMeta?.flag ?? "🏳️"}</span>
      </span>

      {/* VS */}
      <span className="text-[10px] font-bold text-slate-600">VS</span>

      {/* Away */}
      <span className="flex items-center gap-1.5 truncate text-xs font-medium text-white">
        <span className="shrink-0">{awayMeta?.flag ?? "🏳️"}</span>
        <span className="truncate">{match.away}</span>
      </span>

      {/* Meta */}
      <span className="shrink-0 text-[10px] text-slate-500">
        Grp {match.group} · MD{match.matchday}
      </span>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/4 px-4 py-3 text-center">
      <div className="text-base font-bold text-white">{value}</div>
      <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">
        {label}
      </div>
    </div>
  );
}
