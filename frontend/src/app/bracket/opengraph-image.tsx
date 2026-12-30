import { ImageResponse } from "next/og";

import { WORLD_CUP_HISTORY } from "@/lib/worldcupData";

export const alt =
  "Spain, World Cup 2026 champions: the final and semi-finals of the bracket";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const final = WORLD_CUP_HISTORY.find((edition) => edition.year === 2026)!;
const finalScorer = final.finalGoals[0];

// Winner first in each tie.
const SEMI_FINALS: [string, string][] = [
  ["ESP", "FRA"],
  ["ARG", "ENG"],
];

function SemiFinal({ winner, loser }: { winner: string; loser: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 18,
        background: "rgba(255,255,255,0.05)",
        border: "1px solid rgba(255,255,255,0.10)",
        borderRadius: 12,
        padding: "12px 24px",
      }}
    >
      <span
        style={{
          fontSize: 16,
          fontWeight: 700,
          letterSpacing: 3,
          color: "#94a3b8",
        }}
      >
        SF
      </span>
      <span style={{ fontSize: 30, fontWeight: 800, color: "#f8fafc" }}>
        {winner}
      </span>
      <span style={{ fontSize: 18, fontWeight: 700, color: "#64748b" }}>v</span>
      <span style={{ fontSize: 30, fontWeight: 700, color: "#64748b" }}>
        {loser}
      </span>
    </div>
  );
}

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background:
          "linear-gradient(120deg, #020617 0%, #0b1b46 55%, #2e1065 100%)",
        color: "#e2e8f0",
        padding: "40px 48px",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div style={{ fontSize: 30, fontWeight: 800, color: "#cbd5e1" }}>
          World Cup 2026 Bracket
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 20,
            fontWeight: 700,
            color: "#c4b5fd",
            border: "1px solid #7c3aed",
            borderRadius: 999,
            padding: "8px 18px",
          }}
        >
          Matchday Huddle
        </div>
      </div>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          style={{
            fontSize: 22,
            fontWeight: 700,
            letterSpacing: 6,
            color: "#fbbf24",
          }}
        >
          CHAMPIONS
        </div>
        <div
          style={{
            fontSize: 120,
            fontWeight: 900,
            color: "#f8fafc",
            lineHeight: 1.05,
          }}
        >
          {final.winner.toUpperCase()}
        </div>
        <div style={{ fontSize: 28, color: "#cbd5e1", marginTop: 6 }}>
          {`Final: ${final.winner} ${final.finalScore} ${final.runnerUp}${final.extraTime ? " (a.e.t.)" : ""} · ${finalScorer.player} ${finalScorer.minute}`}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 28 }}>
        {SEMI_FINALS.map(([winner, loser]) => (
          <SemiFinal key={winner} winner={winner} loser={loser} />
        ))}
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 20,
          color: "#94a3b8",
        }}
      >
        <div style={{ display: "flex" }}>matchdayhuddle.com/bracket</div>
        <div style={{ display: "flex" }}>Final bracket and leaderboard →</div>
      </div>
    </div>,
    { ...size },
  );
}
