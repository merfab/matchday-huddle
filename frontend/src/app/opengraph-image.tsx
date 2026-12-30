import { ImageResponse } from "next/og";

export const alt = "Matchday Huddle: live football tables, fixtures and news";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const LEAGUES = [
  "Premier League",
  "La Liga",
  "Bundesliga",
  "Serie A",
  "Ligue 1",
  "UCL",
];

export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "0 90px",
        background:
          "linear-gradient(135deg, #0f172a 0%, #1e1b4b 60%, #3b0764 100%)",
        color: "#f8fafc",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
        <div
          style={{
            width: 96,
            height: 96,
            borderRadius: 24,
            background: "linear-gradient(135deg, #d946ef, #7c3aed)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 60,
          }}
        >
          ⚽
        </div>
        <span style={{ fontSize: 72, fontWeight: 800 }}>Matchday Huddle</span>
      </div>
      <span style={{ marginTop: 28, fontSize: 34, color: "#cbd5e1" }}>
        Live tables, fixtures, match centre, news and FPL
      </span>
      <div style={{ display: "flex", gap: 14, marginTop: 44 }}>
        {LEAGUES.map((league) => (
          <span
            key={league}
            style={{
              fontSize: 24,
              padding: "8px 20px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.15)",
            }}
          >
            {league}
          </span>
        ))}
      </div>
    </div>,
    size,
  );
}
