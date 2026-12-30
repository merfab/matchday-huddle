import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Fantasy Premier League",
  description:
    "Your FPL team on a pitch: gameweek points against the average, rank movement and points history.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
