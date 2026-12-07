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

To draft a batch, enter 1–50 players under **Draft a player batch** and select **Review player batch**. Edit the generated players, choose a **Reserve league**, then select **Add batch to reserve**. **View unsigned reserve** opens that league’s pool. The batch saves together after every profile passes validation.

In **Manage leagues**, save a draft, preview the calendar, then select **Publish season**. Paired interleague drafts must name each other before publication. Publish the next season after the league crowns a champion. Roster changes apply to games whose inputs have yet to be frozen.

## Playback and season maintenance

Open **Manage → Admin** to set league pitch delays, round breaks, and exhibition pitch delays in seconds, with a 1-second minimum. Saved settings override the host’s environment defaults. The league runner resumes from its committed checkpoint with the new pace. A round break already on the calendar keeps its scheduled end.

Use **League playback overrides** to set either delay for one league. A blank field inherits the global value. Pitch overrides apply when the runner opens a game, using the home league for interleague games. Round breaks apply to constant play. Paired calendars wait for both leagues' breaks. Season resets keep overrides. A reseed replaces leagues along with their overrides.

Use **Backfill secondary positions** to apply the current generation odds to eligible rostered and unsigned players. Younger DHs with no saved defensive training are the most likely to gain a field position. The job keeps existing training and saved DH-only edits. Future lineups use the added positions when their game inputs are frozen.

Use **Simulate round now** to finish the selected constant-play round from its latest checkpoint. Regular-season interleague partners advance together. The next round uses the normal pace and break.

**Reset current seasons** replays the published regular schedules with the current engine and clears their results, playoffs, stats, and Injured List entries. It keeps clubs, rosters, rules, and archived seasons. A dated calendar keeps its dates and uses the usual catch-up behavior for past starts. Reset requires both sides of a shared calendar to be current.

**Reseed leagues** replaces all leagues and game history with new Continental and Coastal presets at the chosen seed and length. Accounts, world customization, unsigned players, and playback settings persist. Maintenance requires typed confirmation and saves a separate SQLite backup in the host’s `backups/` directory by default. The reset dialog lets you skip that backup for a disposable world.
