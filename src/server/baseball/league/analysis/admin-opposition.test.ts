import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import { spectatorFixture, spectatorSnapshot } from '#server/baseball/simulation/games/spectator-fixture';
import type { ExhibitionSnapshot } from '#models/exhibition';
import { adminOpposition } from './admin-opposition.ts';

it('keeps frozen evidence private and shows the change from observed pitches to admins', () => {
  const player = exhibitionFixture.away.lineup[0];
  const season = { pitches: 50, shows: 1, attempts: 2, contacts: 20, left: 12, right: 8 };
  const fixture = {
    ...exhibitionFixture,
    oppositionReports: {
      away: {
        version: 1 as const,
        cutoff: 10,
        players: {
          [player.id]: { name: player.name, bats: 'right' as const, season, recent: season },
        },
      },
    },
  };
  expect(spectatorFixture(fixture).oppositionReports).toBeUndefined();
  const snapshot = {
    ...fixture,
    status: 'final',
    result: { oppositionEvidence: { away: { [player.id]: season } } },
  } as unknown as ExhibitionSnapshot;
  const visible = spectatorSnapshot(snapshot);
  expect(visible.status === 'final' && visible.result.oppositionEvidence).toBeUndefined();
  expect(snapshot.status === 'final' && snapshot.result.oppositionEvidence).toBeDefined();
  const report = adminOpposition(fixture)[0];
  expect(report).toMatchObject({ against: 'away', cutoff: 10 });
  expect(report.players[0]).toMatchObject({ id: player.id, season });
  expect(report.players[0].current).toBeUndefined();
});
