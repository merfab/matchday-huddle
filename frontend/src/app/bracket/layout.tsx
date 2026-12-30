import type { Metadata } from "next";

// page.tsx is a client redirect, so the route's share metadata lives here.
// The opengraph-image / twitter-image files supply the thumbnail automatically.
const TITLE = "World Cup 2026 Bracket Challenge — Matchday Huddle";
const DESCRIPTION =
  "The final World Cup 2026 knockout bracket, Round of 32 to Spain's win in the final, and the closing leaderboard.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/bracket",
    type: "website",
    siteName: "Matchday Huddle",
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default function BracketLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
