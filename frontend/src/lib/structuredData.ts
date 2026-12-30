import { type ClubMatch, domesticLeague } from "./clubs";
import { leagueName } from "./metadata";
import { SITE_URL } from "./siteUrl";
import { getDisplayName } from "./teamNames";

// Google may show this trail in place of the address; a club with no league has none.
export function clubBreadcrumbs(teamName: string, matches: ClubMatch[]) {
  const league = domesticLeague(matches);
  return (
    league && {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: leagueName(league),
          item: new URL(`/standings/${league}`, SITE_URL).href,
        },
        { "@type": "ListItem", position: 2, name: getDisplayName(teamName) },
      ],
    }
  );
}
