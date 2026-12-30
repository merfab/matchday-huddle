import { redirect } from "next/navigation";

export default function HomeRedirect() {
  redirect("/standings/premier_league");
}
