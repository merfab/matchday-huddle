# Changelog

What changed on Matchday Huddle that a visitor would notice, newest first.
Each heading is the day the change reached `main`, which is normally the day it went live.
Internal work (CI, refactors, dependency bumps) is left out.

## 2026-12-30

### Fixed

- Club and player pages say when a squad or profile is a saved copy that may be out of date, not only when scores are.
- Statto says when it can't reach any of its news sources, instead of answering as if there were none.
- When only some news sources are down and the rest have no answer, Statto names the ones it couldn't check.

## 2026-12-29

### Changed

- Match lists show HT, ET or Pens during half-time, extra time and penalties when our data source reports them, instead of always Live.
- League pages show games in play at the top of Results, instead of in a separate Live tab.
- The Matches page carries on into the following days below the day you pick, so quiet days no longer leave it nearly empty.
- The Matches page puts each day in one panel without gaps between leagues, and shows kickoff times on one line, so more games fit on the screen.
- The Matches page now shows each game as its own tile, up to three across, with clearer kickoff times and long club names in full.
- The Matches page is now one centred list, with every kickoff time and score in a single line down the page, instead of tiles that left gaps.
- Long club names are shorter, such as Racing Santander, Lens and Schalke, and Paris FC is no longer shown as just Paris.

### Fixed

- Games with the same kickoff time stay in place on the Matches page when scores update, instead of swapping rows.
- Home and away teams line up exactly in match lists, and the outline around a selected button keeps its shape.
- The Champions League table is back: when our data source sends it empty, we work it out from the results.
- Search finds clubs by the names we show, such as Bayern Munich, Celta Vigo and Racing Santander.
- League tables no longer go blank when our data source sends an empty one: the last good table stays up for a day, marked as possibly out of date.

## 2026-12-28

### Added

- Pick your favourite club with the star on its page: its match comes first on the Matches page, and it stands out in tables and match lists.
- Statto knows who is injured or suspended in the Premier League, its players' goals and minutes this season, any big-league club's latest league and Champions League results and next match, and more of players' career history.
- The new Matches page shows every league's games in one place, day by day from yesterday to the week ahead, with live scores.
- Save Matchday Huddle to your phone's home screen: it gets its own icon and opens like an app.

### Changed

- Live scores on league pages stay up to date when many leagues play at the same time.
- The "Live updates are delayed" message shows up less often when no matches are on.
- News and its daily brief update when you open the page or come back to it later, instead of showing old stories.
- Small text on league pages is bigger and easier to read.
- Club badges in the match list appear sooner on phones, because they reuse the table's copy.
- Links to clubs and players light up while a page that nobody has opened yet is being prepared.
- League pages no longer show a grey outline before the table.
- Club badges are much smaller to download, so they appear sooner on phones.
- Club and player pages arrive with their content already on them, instead of an empty outline first.
- League pages open faster: a ready-made copy is served at once, then live scores update as before.
- Search engines get a list of every league, club and top scorer page.
- World Cup moved from the top menu to the bottom of every page, now that the tournament is over.
- Search engines are told the site's name and logo, and club pages point them to the club's league.

### Fixed

- Statto looks football facts up before answering instead of relying on memory, so it knows that Salah left Liverpool.
- Ask Statto to compare a Premier League player with one who has left the league, and it checks where the other plays now.
- Match lists work in browsers that block saved site data, instead of crashing the page.
- A match without a confirmed kickoff time shows "TBC" on the right day, instead of a made-up time that could land on the day before.
- Le Mans's badge shows in the Ligue 1 table instead of a broken image.
- League tables mark the right European and relegation places: Ligue 1's 4th to 6th, no Conference League place for the Premier League's 6th, and play-offs for 16th in Germany and France.
- Ask Statto how two clubs compare and it counts their league and Champions League meetings from recent years, not only this season's.
- Statto finds the club you ask about, so it can answer questions about squads and coaches.
- Ask Statto for the next games and it lists the soonest ones, not the last day of the season.
- When live data can't be reached, Statto uses the last saved upcoming games and tables, or says it can't check, instead of making up an answer.
- The page no longer shows through around the keyboard while you type in the chat on an iPhone.
- Tapping a text box on an iPhone no longer zooms the page in, which hid the chat's Send button.
- On phones, keyboard and screen reader users stay inside the open Statto chat instead of reaching the page hidden behind it.
- Opened from an iPhone's home screen, the strip behind the clock is dark instead of white.
- The browser tab names the league you're on instead of only "Matchday Huddle".
- A made-up league, club or player address is now a real "not found" page.

## 2026-12-27

### Changed

- Questions to Statto can be up to 2,000 characters long.

## 2026-12-26

### Changed

- On phones and tablets, the button for chatting with Statto sits in the top menu instead of floating over tables and scores.
- Sharing the bracket shows the finished tournament: Spain as champions, the final and the semi-finals, instead of an invitation to make picks.
- The News page's top story has more relaxed line spacing on tablets and desktops.
- The World Cup page no longer has extra space above the archive banner.

### Fixed

- Statto's message limit now counts each visitor separately, so one busy visitor no longer uses up everyone else's messages. If you do reach it, the chat tells you to try again in a minute.
- The News page now arrives with its articles already on it, so a brief hiccup on our side no longer replaces the whole page with "Failed to load news". If the articles ever can't load, a Try again button brings them back.
- Club and player pages stay up when our data provider is busy, showing the last details we saved. If there is nothing saved yet, a Try again button appears.
- League, club and player pages say when live updates are delayed, instead of showing older scores as if they were current.
- The Champions League table's colour key says what the places mean there: last 16, play-offs or eliminated.
- Mistyped addresses get a page in the site's own style with a way home, instead of a blank white one.
- "Premier League" is no longer faded at the left edge of the league menu.
- Match dates on club pages and in a match's past meetings stay on one line. The year, as in “Aug 16, ’24”, appears only for matches more than about six months away.
- Each league's Results list now shows the last 20 matches, so it fills its panel like Upcoming instead of stopping halfway down.

## 2026-12-24

### Fixed

- Statto keeps answering when one of its data lookups fails, instead of replying "unavailable". The daily brief no longer loses its research the same way.

## 2026-12-14

### Fixed

- A chat that fails now says so, instead of showing an empty reply.
- Leaving a page mid-load no longer stalls the same data for other visitors.

## 2026-12-13

### Fixed

- The daily brief gets three chances a day to publish, so a dropped run no longer leaves a day without one (as on Dec 1 and Dec 10). A late run fills its own day instead of publishing the next day's brief early.
- During FPL's own maintenance, FPL pages say the data is unavailable instead of "manager not found".

## 2026-11-22

### Fixed

- The daily brief publishes on time. Since September it had often arrived hours late, and on Oct 7 it never came.

## 2026-10-31

### Fixed

- The News page keeps the last good briefing if a refresh fails, instead of showing none for five minutes.
- The daily brief no longer mistakes a season span like "2025-26" for a score.

## 2026-10-11

### Added

- The chat assistant is now Statto, and it's told to check live data before answering.
- League, News, FPL, World Cup, club and player pages have their own titles, descriptions and share cards; other pages share a site-wide preview.
- News league filters draw on league-specific feeds, so La Liga, Bundesliga and Serie A get many more stories. Stories older than 30 days are dropped.

### Changed

- Drawers slide out when closed.
- Pages no longer shift while they load.

## 2026-10-03

### Added

- FPL pitch view with kits and gameweek context.

### Changed

- Redesigned match centre drawer, with shootout scores and match context.
- Player and club drawers match the redesigned full pages.
- Drawers are proper modal dialogs, and standings rows work from the keyboard.

### Fixed

- Live matches in the match centre refresh as they play.

### Removed

- The match centre's events timeline, which was always empty.

## 2026-10-02

### Added

- Search for teams and players from the navbar.
- Redesigned player and club pages with season stats and accurate match lists.
- News: a briefing sidebar showing the full brief, and one two-column feed you can filter by league.
- FPL accepts a pasted team link and explains where to find your manager ID.
- Standings: one tabbed Matches card with team search.

### Changed

- The site opens on the Premier League.
- The World Cup hub leads with the result: Spain 1–0 Argentina after extra time, plus the Golden Boot and Golden Ball.
- The World Cup archive: 2026 added to History (Mbappé's Golden Boot, Rodri's Golden Ball, 308 goals), and the countdown replaced by the champion.

### Fixed

- UCL upcoming fixtures come from live data.
- News timestamps and descriptions display correctly.
- The Transfers tab shows only transfer stories.
- The archived bracket rejects new entries and no longer offers "Start Picking".
- The World Cup record for the highest-scoring final (1958, Brazil 5–2 Sweden).

### Removed

- Match lists from the daily brief, which now covers top stories only.

## 2026-09-13

### Added

- FPL formation view of your squad, a readable gameweek chart, and ownership figures.
- A richer, easier-to-scan standings table.
- A richer daily digest: matchup rows with score chips, league pills and the winner highlighted, readable on mobile.

### Fixed

- The World Cup bracket is rebuilt to match the real tournament results.

## 2026-09-12

### Changed

- The World Cup 2026 hub and bracket are archived read-only now that the tournament is over.
- The daily brief and News moved to the club season: top-five leagues plus the Champions League.
- The bracket's round selector works on mobile.
