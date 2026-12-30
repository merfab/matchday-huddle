import { redirect } from "next/navigation";

// Leagues are now top-level nav items; /standings has no generic view.
export default function StandingsPage() {
  redirect("/standings/premier_league");
}
