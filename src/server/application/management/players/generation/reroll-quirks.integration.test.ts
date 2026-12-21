import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { initializeLeague } from '#server/baseball/league/repository';
import { managedPlayers, rerollManagedTeamQuirks } from '../rosters.ts';
import { managedTeam } from '#server/application/management/leagues/clubs';

it('re-rolls only active team quirks and rejects stale revisions', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 72, preset: 'short' });
  const team = 'north-1';
  const before = managedPlayers(db, team);
  const retired = before.at(-1)!;
  db.prepare('UPDATE players SET retired=1 WHERE id=?').run(retired.id);
  const revision = managedTeam(db, team).revision;
  const updated = rerollManagedTeamQuirks(db, team, { revision });
  expect(updated.length).toBeGreaterThan(0);
  expect(updated.some((player) => player.id !== retired.id)).toBe(true);
  expect(
    db.prepare('SELECT player,revision FROM players WHERE id=?').get(retired.id),
  ).toMatchObject({
    player: JSON.stringify(retired.profile),
    revision: retired.revision,
  });
  for (const player of updated) {
    const previous = before.find((p) => p.id === player.id)!;
    if (player.id === retired.id) {
      expect(player.profile).toEqual(previous.profile);
      continue;
    }
    const { quirks, quirkGeneration, ...rest } = player.profile;
    const original = { ...previous.profile };
    delete original.quirks;
    delete original.quirkGeneration;
    expect(rest).toEqual(original);
    expect(quirkGeneration).toMatchObject({ source: 'generated', quirks });
    expect(player.revision).toBe(previous.revision + 1);
  }
  expect(() => rerollManagedTeamQuirks(db, team, { revision: revision + 1 })).toThrow();
});
