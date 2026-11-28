# CLAUDE.md: Delta Hawks web portals

Public repo. Never add athlete data, names, CSV or JSON data files here. The data pipeline lives in
the private repo kevinwelling12/delta-hawks-pipeline (on the Mac, a clone in the sibling folder ../delta-hawks;
read its CLAUDE.md for the model and data). Its "Update portal" GitHub Actions workflow checks out this repo for the
templates, rebuilds and publishes the data, so a template change merged to main is used by the next data run.

- templates/: the portal pages, the single source for both builds. The claude.ai build injects data
  with ../delta-hawks/scripts/build_portal.py; this repo's build.py leaves the data block empty and
  defers the portal's script until src/gate.js has signed the user in and loaded the data.
- Firestore: members/{email lowercase} {role: admin|coach, name, added, by}; portals/{xc|track}
  {version, chunks, bytes, as_of, updated}; portals/{key}/chunks/NNN {data: gzipped JSON bytes}.
  entries/{date|meet} {meet, date, going: {Name: yes|no|maybe|''}, updated, by} (Who's going, below).
  Rules in firestore.rules: the pipeline's workflow publishes them (scripts/deploy_rules.py) on its next rebuild after a merge to
  main, so no trip to the Firebase console; trigger "Update portal" by hand to publish them sooner. 'family' role is
  reserved: before adding it, decide what families see (own runner only, or team views with first
  name + last initial) and split the data so the rules can enforce it.
- Test: no Java on the Mac, so no Firestore emulator. Two checks after any gate change:
  1. Real SDK: load the built page (or the live site) in Playwright WebKit (desktop and iPhone) and
     confirm the sign-in card appears with no page errors. A stub Firebase missed a settings() call
     that threw in the real SDK and blanked the page in every browser (2026-09-27).
  2. Signed-in flows: stub Firebase serving the real chunks, in WebKit: first visit, return visit
     (saved copy), newer version, removed member, stalled connection.
  Also check the live rules: an unauthenticated read of portals/xc must be denied.
  Serve local test pages only on this Mac: `python3 -m http.server --bind 127.0.0.1 PORT` from the scratchpad,
  never the pipeline's portal/ folder on all interfaces (a server like that exposed every athlete's data
  on the home Wi-Fi until 2026-09-27).
- Gate behavior (src/gate.js): first visit on a device checks members/{email}, downloads the portal,
  saves the gzipped copy in IndexedDB and remembers the member in localStorage ('dh-member'). Return
  visits open from that copy at once and check membership and version in the background (removed:
  clear and reload to "Not on the list"; newer: download and show a reload note). On a first visit, a read refused
  right after Google sign-in (Firestore not yet holding the new token) gets a fresh token and two retries before
  the error card; the card names the error code and step (2026-10-02, a new user's first load failed until reload). "Loading..." shows
  only after 600 ms (inline script in gate.html, which also covers gate.js failing); gate.js has a
  20 s watchdog naming the stuck step. If the portal script errors on start, the copy is dropped and
  the page reloads once. Pull to refresh exists only in the home screen web app (standalone).
  The footer shows a version stamp (build time Pacific + commit) to tell whether an update arrived;
  GitHub Pages sends max-age=600, so devices can hold a page for 10 minutes.
- "This week" tab: build.py reads the latest practice schedule from the club blog (scripts/week_schedule.py: the
  RSS feed for links, then the post page, since the feed is cut off) and adds the tab to both web portals. Nothing is
  saved in the repo. pages.yml rebuilds every 3 hours so a new Sunday post appears on its own; if the blog can't be
  read the pages build without the tab. `python3 build.py --no-schedule` skips it. Not in the claude.ai build.
- Course PRs (XC Projections tab, admins and coaches, web build only: src/course_prs.js): a second view next to Expected with each
  2026 roster athlete's fastest clock time on the next scheduled meet's course, at their race distance there (one decimal,
  rounded up to the tenth), girls and boys side by side for a screenshot. Hide it from the 'family' role if that is ever added.
- Meet report (XC Meets tab, Report view, the default; Results is the old race table): one Hawks club meet at a glance
  for the staff. A race lists whoever ran for the Delta Hawks in it, by the results row's team (past Hawks show at past
  meets, not at later meets for other teams; Unattached counts only for the active roster). On a tied place the row with the
  athlete's name wins, else the one Hawks row (2026-10-06: before that the last tied row won, which dropped Hawks tied with
  another team's runner). Expected times come from the pipeline's scripts/meet_reports.py as D.reports = {v, since, x: {"date|meet|
  race|place|floor(seconds)": [expected, lo, hi]}}: the projection on the morning of the meet (strict refit), shifted by the
  median of how the rest of the race ran against their own projections, with the 80% range. Without D.reports the report
  still shows PBs, course bests, records, team scores and the day, with a note. Team scores are unofficial (full fields,
  teams of 5+, 6th and 7th displace); meets with other rules go in SCORING by "date|meet", e.g. American River Open and PR Palooza 2026: teams of 3+, 4th and 5th displace; Palooza checked against the timer's points). Highlights and Check in with were removed (2026-10-06): everything sits in the race tables, with badges (record, PB,
  course best, top 10, first race) and notes under the name (the record's rank, a second club race in a row past range). Results are shown in seconds against
  expected ("14 s faster", "right on it", "49 s slower"), with the likely (80%) range as times under Expected and "inside
  range", "ahead of range by N s" or "past range by N s" beneath; green and red only outside the range (2026-10-05; replaced
  five % bands, which read as mixed signals when ranges differed in width). On phones the Expected column is hidden: "exp 7:47" sits under
  the time and the result line carries the range ("inside 6:42 to 9:02", "past 8:19 by 16 s"). Results past range (slower than likely) are for the coaches: hide them, or the
  report, if the 'family' role is ever added.
- Mile pace (2026-10-16): clock time over the race distance ("5:38/mi"), under the time in the meet Results and Report tables
  and in each race-history line on athlete pages. Distance from x.dist, else read from the race name (raceDist also reads
  "2000 Meters"). Display only: the model's baseline stays the 1.5 mi Gibson Ranch equivalent.
- Measured course lengths (2026-11-13, Kevin): MEASURED in the template maps a course to its length in meters from the course
  map data, currently American River College 1730 (posted 1900 m, 1.2 mi, 2000 m). Paces there use it (meet result rows find
  their course through the runners' races), and the runner page's course list and the Courses tab show "1,730 m (listed 2000 m)".
  Display only: the pipeline keeps the posted labels, since the strict backtest predicts better with them (Hawks 32.8 s vs
  33.5 s at 1730 m). The Courses tab's % and "Time here" stay at the posted distance.
- Projections tab, one meet: athletes grouped by race in the order of the meet's races in D.meta.schedule (the pipeline lists a
  split meet's top fields first), then a "Marked as not going" section for upcoming entries with out=true (the pipeline's entry
  list; 2026-10-11). Those entries keep an expected time but no place, and the meet report's "Next up" count leaves them out.
  At a meet with races of different lengths (age groups, e.g. Nationals; 2026-11-06, Kevin) the not-going athletes are grouped
  by the race they would have run ("Not going: 4000 Meters 13-14"), in the meet's race order; one whose age group is not certain
  has entries in two races and shows once, under "A or B", with the expected time at each.
- Simulation tab (2026-10-13, XC): shown only when the data has D.sims (the pipeline's scripts/meet_sim.py, for an upcoming
  meet with public entry lists). Per race: team place chances as a bar, median points with the 8-in-10 range, teams that
  usually finish ahead, and each Hawk's likely place, 8-in-10 place range and top-10 chance, with Boys/Girls chips. The
  Hawks in each race are the ones the Projections tab has there. Team scores unofficial, same rules as the meet report.
  A gender with fewer than 5 Hawks going (D.sims[0].both) shows one 'Either race' table instead: each Hawk's place in both races,
  the Projections tab's race shaded; on phones Expected and Top 10 fold into the place cell so it fits without sideways scrolling.
- Simulation tab note (2026-11-12): S.note shows after the entries sentence for posted entries too (CCC Nationals 2026), and the calibration paragraph names the league meets only when S.extra is set.
- Simulation tab, no team score and age awards (2026-11-18, Kevin, CCC Nationals): S.no_team (config no_team) drops the team place line and the scoring sentence (Kevin: the Hawks have too few runners for any team competition there, so no team scores anywhere for that meet). S.age_awards (config age_awards, 25) adds each Hawk's place among runners of the same age on Dec 31 in the race (h.age, h.age_n, h.age_place [10,50,90]) and the chance of a top-25 age medal (h.award): columns 'Among same age' and 'Top 25' on desktop; on phones both fold into the Likely place cell. The calibration paragraph now says "Entrants' outside results" when S.extra is set (it named Chico's league meets).
- Race day tab (2026-11-19, Kevin, CCC Nationals): shown when the first sim has S.live (the pipeline's sim config 'live'). One card per Hawks race in start order: start time in the meet's zone plus Pacific (L.tz, L.tz_offset hours), starting box, a Live results link to the timer's page for that race (Finish Timing's trackscoreboard.com for Nationals) and an All events link, then each Hawk's bib (h.bib), expected time and range, likely place and same-age place with top-25 chance (from the sim). Phones: bib under the name, same-age place under Likely place. Race day and Simulation sit first in the tab bar, before Projections (Kevin, 2026-11-19); both stay hidden without sim data, and Projections still opens by default. Links only: the page reads nothing from the timer. Finish Timing serves live results from its own Firebase database; reading that from our app was not done without the timer's permission (option discussed with Kevin).
- Live tab: added 2026-10-21 (web PR #24), used at Flat SAC 2026, removed 2026-10-24 at Kevin's request; the code is in git history.
  Simulation tab: S.src names where entries came from (default athletic.net).
- Course maps (2026-10-31, XC Projections tab): when D.course_maps has the selected meet (the pipeline's scripts/course_maps.py),
  a collapsed "Course maps" section sits under the meet's line, one course at a time by chip (label and age groups), with
  length, climb and high point, the SVG map and elevation profile from the pipeline, and the source note. The SVGs carry cm-*
  classes styled here (route yellow on a fixed dark edge in both themes; trails and text from the theme variables).
- Course maps on the Meets tab (2026-11-12, Kevin): the Report view shows a collapsed "Course map" section under the race tables when D.course_maps_all has the meet's course (one entry per course from the pipeline, whatever the date: Flat SAC, American River College, Chico, Springview, Lagoon Valley, Bedwell, Cedarville). It opens on the map closest to the median distance the Hawks ran there. Both tabs share cmRender(el, C, id, pick) with per-view chip and open state.
- Courses tab (2026-11-13, Kevin, after Meets; laid out like the high school apps): the course ratings moved here from Method.
  One row per course and distance, fastest first: a bar centered on the reference (Gibson Ranch 1.5 mi), % faster or slower,
  and "Time here" for the entered reference time in mild weather. Chips: this season's schedule (default), Hawks any year
  (courses in D.results), All courses (every rated course); a search box filters by name or town. Choice kept in 'dh_crs'.
- Multi-distance meets (2026-11-02, XC Projections tab): a schedule entry with multi (the pipeline's Multi=Y, first used for the
  Delta Hawks and Buffalo Chips Team Challenge) shows one table per gender, one row per athlete, a column per distance (shortest
  first, with its start time from m.starts), each with the expected time, 8 in 10 range and course best; no places. Phones hide the
  rank column so it fits 390 px. Course PRs for such a meet: a column for every distance the roster has raced on the course, exact
  distances only. The runner page lists each distance as its own upcoming row with "Distance not set yet".
- Unofficial results (x.unof / y.unof, from the pipeline's data/unofficial_results.csv, watch times): an "Unofficial" badge in race
  history, "(unofficial)" in the Meets selectors, a note on the results and report views, no place when none was recorded, no team
  score, no "field ran fast/slow" figure, and left out of Records, course bests (report badge and Course PRs) and the course
  ratings' finish counts.
- Who's going (2026-11-05, admins, XC web build only: src/entries.js): a "Who's going" button next to the Projections tab's meet
  menu for upcoming meets opens a panel listing the 2026 roster (D.meta.roster, Girls/Boys/Others) with Yes, Maybe and No; a second
  tap clears. Each tap writes entries/{date|meet} (merge). The pipeline's hourly check (scripts/sync_entries.py) copies it into
  data/entries.csv, the app winning for every name it has set, and rebuilds only when something changed. The panel compares with
  D.meta.entries (entries.csv as of the last rebuild) to show changes not in the projections yet. gate.js exposes DH_DB and DH_EMAIL.
  Tested in Chromium (desktop and iPhone size) with a stub Firestore on real data; WebKit was not available in the cloud session.
- Tabs (2026-11-28, both portals): the open tab sits in the address (#meets) so Back, Forward and shared links work; on load the
  address wins over the saved tab (dh_tab / dht_tab). Only the tab goes in the address, never an athlete or other name. Arrow keys,
  Home and End move between tabs (one tab in the Tab order at a time). On phones the tab bar fades whichever edge hides tabs.
- Don't call db.settings() with long-polling options: this SDK auto-detects by default and throws if forced.
- Kevin prefers plain, direct writing: no em dashes, no filler.
