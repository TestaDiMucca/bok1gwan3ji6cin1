# Accounts and season publishing

## Create the first admin

Stop the dev server and run the built app against the same `BASEBALL_DATA_DIR`.

```sh
npm run build
npm start
```

Open [local sign-in](http://127.0.0.1:3000/sign-in). On a fresh world, sign in with the default admin credentials from the design spec and choose a new password. Bootstrap requires a direct loopback connection to the built server. After rotating the password, restart dev to continue with hot reload.

The built app defaults to loopback on port 3000. Set `PORT` for a different port or `HOST=0.0.0.0` to share it on a trusted LAN after bootstrap.

## Edit and publish

Admins manage accounts, cities, and name pools. Commissioners edit leagues and rosters, draft unsigned players, and fill blank player fields from **Manage → Players**. Spectators can browse without an account.

To draft a batch, enter 1–50 players under **Draft players** and select **Draft bulk**. Edit the generated players, then select **Add batch to world pool**. **Draft single player** opens the editor for one new person. **View world player pool** opens the shared unsigned pool in the current world. The batch saves together after every profile passes validation.

In **Manage leagues**, select **Create league**. Direct setup and Wizard use the same setup data. Generate a preview and edit its clubs. Use **Edit staff** in **Teams and cities** for roster and manager choices. Select **Save draft** to stop. Use **Resume** to continue. A saved setup does not create world records or reserve unsigned players.

League setup groups related locales, including Spanish and Cantonese. Generation selects a locale from the group with the setup seed. Existing drafts keep their specific locale until it is changed.

Select **Complete setup** to create the league and its children in one transaction. If a source record changed, correct the setup and try again. Completion does not publish a season. Preview the calendar, then select **Publish season**. Paired interleague drafts must name each other before publication. Publish the next season after the league crowns a champion. Roster changes apply to games whose inputs have yet to be frozen.

## Scrub games

**Scrub** is always the last entry in the league directory and management league list. It remains visible when there are no ordinary leagues or when future scrub games are disabled.

Each world runs one daily game at 18:00 in the host time zone. **Manage → Leagues → Scrub** has an optional pitch delay in seconds. A blank value uses the world exhibition pitch delay. Changes apply at the next pitch delay. Admins can change the time or disable future games at **Manage leagues → Scrub settings**. These changes do not stop an active game. A world pause stops scrub playback and new starts. Resume restores the active game first, then checks only the latest due slot.

A game requires 18 healthy, non-retired unsigned people. Preparation can retry while the pool grows before game time. A shortage at the scheduled start consumes that date's slot. Adding people afterward does not retry the same date. A saved game keeps its frozen people if one later signs for a club. Scrub changes only readiness for actual participants. It does not add ordinary statistics, injuries or fatigue. The **Games** tab keeps the latest final until another game starts. The page shows countdowns to the next game and its lineup preparation when no game is live. During a live game, the league card shows **Now playing** with the Live indicator. Lineups are prepared one hour before the scheduled start. A time change inside that hour prepares them during the settings save. Before preparation, **Players** shows cards for the eligible unsigned pool. After preparation, it shows the announced teams and cards under **Substitutes**. Eligibility is checked again at game start; preparation does not reserve players. Spectator pages have no settings link. Admins open settings from the Scrub entry in **Manage leagues**.

## Playback and season maintenance

Open **Manage → World → Playback and maintenance** to set league pitch delays, round breaks, and exhibition pitch delays in seconds, with a 1-second minimum. Saved settings override the host’s environment defaults. The league runner resumes from its committed checkpoint with the new pace. A round break already on the calendar keeps its scheduled end.

Use **Manage → Leagues → [league] → League playback overrides** to set either delay for one league. Admins can also use the league selector in **Manage → World**. A blank field inherits the global value. Pitch overrides apply when the runner opens a game, using the home league for interleague games. Round breaks apply to constant play. Paired calendars wait for both leagues' breaks. Season resets keep overrides. A reseed replaces leagues along with their overrides.

Use **Backfill secondary positions** to apply the current generation odds to eligible rostered and unsigned players. Younger DHs with no saved defensive training are the most likely to gain a field position. The job keeps existing training and saved DH-only edits. Future lineups use the added positions when their game inputs are frozen.

Use **Simulate round now** to finish the selected constant-play round from its latest checkpoint. Regular-season interleague partners advance together. The next round uses the normal pace and break.

**Reset current seasons** replays the published regular schedules with the current engine and clears their results, playoffs, stats, and Injured List entries. It keeps clubs, rosters, rules, and archived seasons. A dated calendar keeps its dates and uses the usual catch-up behavior for past starts. Reset requires both sides of a shared calendar to be current.

**Reseed leagues** replaces all leagues and game history with new Continental and Coastal presets at the chosen seed and length. Accounts, world customization, unsigned players, and playback settings persist. Maintenance requires typed confirmation and saves a separate SQLite backup in the host’s `backups/` directory by default. The reset dialog lets you skip that backup for a disposable world.

## World ownership

Accounts and sessions belong to the installation. Admin access applies to all registered worlds. An editor needs an explicit grant for each world; signing in does not create a grant. Existing editors keep access to the imported default world. Creating an editor through a world's account form grants access to that world. Admins create worlds from **Admin** in a modal. An uploaded map has a verification page in that modal. The new world opens after creation. Admins assign editor grants, pause or resume, and delete the current world from **Manage → World**. Deletion requires typed name confirmation. New worlds contain cities and towns only; add leagues afterward.

Each world has its own database, runtime, artwork cleanup, maintenance lock, exhibition sessions, and write worker. The default world keeps its existing `world.sqlite` path. Other registered worlds use `worlds/<opaque-id>/world.sqlite`. Scoped pages and API requests keep the world ID in the URL, so two browser tabs can view different worlds without changing a global selection.

World and artwork reads use a reusable read worker for persistent worlds. Management previews use the same worker. Admin maintenance and SVG map validation run in task workers. The write queue retains its single SQLite writer. Region edits, city demographics and rail refreshes run through that queue.

Prepared reads that take at least four seconds write their duration, query fingerprint and caller to `long-queries.log` in the world directory. The file is ignored by Git. Change `longQueryThresholdMs` in the storage module to adjust the threshold. The log excludes bound values.

See the [database model](database-model.md) for the main storage relationships and ownership boundaries.

On first startup, the app registers an existing `world.sqlite` as the default world and creates `installation.sqlite` beside it. The installation catalog stores shared accounts, sessions, and editor grants. League data, players, managers, artwork, and game checkpoints stay in each world's database.

Before it moves existing accounts, startup saves `backups/world-before-installation.sqlite`. The import can resume after an interruption. Back up `installation.sqlite` and the world directories to preserve a complete installation. A world backup alone does not include current shared credentials.

`GET /api/worlds` lists registered worlds. Scoped APIs use `/api/worlds/<id>/...`, and scoped pages use `/worlds/<id>/...`.

Default-world legacy routes are aliases of the same handlers. They do not create another simulation or exhibition. Server runtimes start during Fastify readiness; tests that poll storage directly must first await `app.ready()`.

## Interests and city scenes

Player editors offer up to three **Interests** from the shared weighted catalog in `src/data/generation/interests.ts`. New players and deterministic backfill use this pool. The catalog contains very common, common, and rare choices. Saved legacy hobbies become interests; unmatched text remains an imported entry with zero generation weight and migration provenance. Explicit empty selections and frozen game inputs are preserved.

City scenes select one to three interests with relative weights. City pages show scene affinity for hometown players as matching scene weight divided by total scene weight. Hometown identity is a separate affinity component. These values do not change player ratings or game performance.

**Fill blank player fields** also assigns missing hometowns from the current world's cities, weighted by population with a repeatable per-player seed. Existing hometowns, names, interests, ratings, and frozen game inputs are preserved. No hometown is assigned if the world has no cities.

## Switching and managing worlds

Use **More → Worlds** to switch the page into a world, with its running/paused state shown in the submenu. Each tab keeps its own selection in its URL. Manage and Admin home provide the installation-wide world list; **World** edits the selected world, and **Playback and maintenance** opens that world's pacing and maintenance screen.

Pausing drains committed game writes and stops all leagues in that world. Other worlds keep running. On resume, constant-play leagues keep their remaining pitch, warmup/wrapup, and round delays. Dated calendars retain their published starts and use bounded catch-up. Paused state and pending lifecycle intent survive restart. Maintenance that advances or rebuilds leagues reports that the world must be resumed first.

Deletion requires typing the selected world's name and removes its leagues, people, artwork, and world-owned backups. Shared accounts and other worlds are preserved. Retried or interrupted cleanup uses a metadata tombstone; deleted IDs are never reused. Deleting the last world leaves installation administration available so a new world can be created.

## Player origins

The World form configures the share generated abroad (30% by default). Setup rosters, single and bulk drafts, and player re-rolls choose origin first. Mapped hometowns are population-weighted, then their demographics choose a locale for names and portraits. Foreign places are plain biography text and do not create map markers. Existing names, locales, portraits, ratings, explicit interests, and frozen games remain unchanged during origin backfill. Migration counts and unresolved-origin counts appear in the World form.

## Divisions and postseason

Add a division in the next-season draft. A league can have two to four divisions. Each division must have at least one club when the season is published. The league must have an even total of 4 to 24 clubs. The current season does not change. Division removal is not available.

Each division winner qualifies for the four-club postseason. New seasons rank division winners by wins. Wild cards fill the remaining places. A league with four divisions has no wild cards. Interleague play still requires the 10- and 12-club formats, each with two equal divisions.
