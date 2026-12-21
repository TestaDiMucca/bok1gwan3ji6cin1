import type { DatabaseSync } from 'node:sqlite';
import type { LeagueEcosystem } from '#models/league/ecosystem';
import type { LeagueBatter, LeaguePitcher } from '#models/league/league';
import type { CreationPlayer } from '#models/league/creation';
import { fillSetupFromPool } from './player-pool.ts';

interface GeneratedRoster {
  lineup: LeagueBatter[];
  rotation: LeaguePitcher[];
  bench: LeagueBatter[];
  bullpen: LeaguePitcher[];
}

/** Apply the same pool selection to immediate template and club creation. */
export function poolGeneratedRoster(
  db: DatabaseSync,
  roster: GeneratedRoster,
  ecosystem: LeagueEcosystem = 'men',
) {
  const slots: CreationPlayer[] = [];
  for (const [role, list, offset] of [
    ['batter', roster.lineup, 0],
    ['batter', roster.bench, 9],
    ['pitcher', roster.rotation, 0],
    ['pitcher', roster.bullpen, 5],
  ] as const)
    list.forEach((profile, index) =>
      slots.push({
        kind: 'generated',
        key: profile.id,
        role,
        slot: offset + index + 1,
        profile: { ...profile },
      }),
    );
  const selected = fillSetupFromPool(db, [{ players: slots }], undefined, ecosystem)[0].players;
  const existing = new Set<string>();
  const profiles = selected.map((player) => {
    if (player.kind === 'generated')
      return player.profile as unknown as LeagueBatter | LeaguePitcher;
    existing.add(player.playerId);
    const row = db.prepare('SELECT player FROM players WHERE id=?').get(player.playerId)!;
    return { ...JSON.parse(String(row.player)), id: player.playerId } as
      LeagueBatter | LeaguePitcher;
  });
  const slice = (role: 'batter' | 'pitcher', start: number, end: number) =>
    profiles.filter(
      (_, index) =>
        selected[index].role === role &&
        selected[index].slot > start &&
        selected[index].slot <= end,
    );
  return {
    lineup: slice('batter', 0, 9) as LeagueBatter[],
    bench: slice('batter', 9, Infinity) as LeagueBatter[],
    rotation: slice('pitcher', 0, 5) as LeaguePitcher[],
    bullpen: slice('pitcher', 5, Infinity) as LeaguePitcher[],
    existing,
  };
}
