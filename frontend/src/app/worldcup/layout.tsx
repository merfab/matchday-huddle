import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "World Cup 2026",
  description:
    "Spain's 2026 World Cup win, the final bracket and every World Cup since 1930.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
