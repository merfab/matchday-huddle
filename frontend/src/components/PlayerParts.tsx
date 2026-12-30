import { StaleNotice } from "@/components/StatusMessage";
import type { SeasonStat } from "@/lib/api";
import { calculateAge, formatBirthDate, positionLabel } from "@/lib/people";
import { getDisplayName } from "@/lib/teamNames";

export function PlayerSeasonStats({
  stats,
  headingLevel: Heading = "h2",
}: {
  stats: SeasonStat[];
  headingLevel?: "h2" | "h3";
}) {
  if (!stats.length) {
    return null;
  }
  const sum = (key: "goals" | "assists" | "played_matches") =>
    stats.some((s) => s[key] != null)
      ? stats.reduce((n, s) => n + (s[key] ?? 0), 0)
      : null;
  const assists = sum("assists");

  return (
    <div>
      <Heading className="mb-4 text-sm font-semibold text-white">
        This season
      </Heading>
      {stats.some((s) => s.stale) && (
        <div className="mb-4">
          <StaleNotice />
        </div>
      )}
      <div className="mb-5 flex gap-3">
        <Total label="Goals" value={sum("goals")} />
        {assists != null && <Total label="Assists" value={assists} />}
        <Total label="Apps" value={sum("played_matches")} />
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-[10px] uppercase tracking-wider text-slate-500">
          <tr>
            <th className="pb-2 font-medium">Competition</th>
            <th className="pb-2 text-right font-medium">Apps</th>
            <th className="pb-2 text-right font-medium">Goals</th>
            {assists != null && (
              <th className="pb-2 text-right font-medium">Assists</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/6">
          {stats.map((s) => (
            <tr key={`${s.competition}-${s.team_id}`}>
              <td className="py-2.5 text-slate-200">{s.competition}</td>
              <td className="py-2.5 text-right tabular-nums text-slate-400">
                {s.played_matches ?? "–"}
              </td>
              <td className="py-2.5 text-right font-semibold tabular-nums text-white">
                {s.goals ?? "–"}
              </td>
              {assists != null && (
                <td className="py-2.5 text-right tabular-nums text-slate-400">
                  {s.assists ?? "–"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-slate-500">
        Competitions where he has scored (top-five leagues and Champions
        League), from official scorer lists.
      </p>
    </div>
  );
}

function Total({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex-1 rounded-xl border border-white/6 bg-white/3 p-3 text-center">
      <div className="text-2xl font-bold tabular-nums text-white">
        {value ?? "–"}
      </div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </div>
    </div>
  );
}

// Position · club · nationality line plus age / born / shirt facts.
export function PlayerMeta({
  player,
  clubName,
}: {
  player: {
    position: string;
    nationality: string;
    dateOfBirth: string;
    shirtNumber: number | null;
  };
  clubName?: string;
}) {
  const line = [
    ...new Set(
      [
        positionLabel(player.position),
        clubName && getDisplayName(clubName),
        player.nationality,
      ].filter(Boolean),
    ),
  ].join(" · ");
  return (
    <>
      <p className="mt-1 text-sm text-slate-400">{line}</p>
      <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <Fact
          label="Age"
          value={
            player.dateOfBirth ? `${calculateAge(player.dateOfBirth)}` : "–"
          }
        />
        <Fact
          label="Born"
          value={player.dateOfBirth ? formatBirthDate(player.dateOfBirth) : "–"}
        />
        <Fact
          label="Shirt"
          value={player.shirtNumber ? `#${player.shirtNumber}` : "–"}
        />
      </dl>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wider text-slate-500">
        {label}
      </dt>
      <dd className="font-medium text-slate-200">{value}</dd>
    </div>
  );
}
