import { expect, it } from 'vitest';
import { neutralPortrait } from '#data/portraits/catalog';
import { exhibitionFixture, exhibitionPitching } from '#fixtures/exhibition';
import { exhibitionTuning } from '#data/simulation/exhibition-tuning';
import { gamePlayers } from '#helpers/game-players';
import { createPlayback } from '#server/baseball/simulation/games/playback';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { displayLeagueGame } from './game-display.ts';

it('loads artwork for live fielders, runners and recent substitutions without loading the full roster', () => {
  using db = openLeagueDatabase();
  const playback = createPlayback({
    fixture: exhibitionFixture,
    pitchers: exhibitionPitching,
    tuning: exhibitionTuning,
    engine: 1,
  });
  const game = playback.snapshot();
  if (game.status !== 'playing') throw new Error('Expected a live game.');
  const players = [...gamePlayers(game.away), ...gamePlayers(game.home)];
  const insert = db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)');
  for (const player of players)
    insert.run(
      player.id,
      'batter',
      JSON.stringify({
        ...player,
        portrait: { recipe: neutralPortrait, customId: player.id },
      }),
    );
  const fielder = game.home.lineup.find(({ position }) => position === 'SS')!;
  const runner = game.away.lineup[1];
  const recent = game.away.lineup.find(({ position }) => position === 'DH')!;
  const unused = game.home.lineup.find(({ position }) => position === 'DH')!;
  const event = playback.advance();
  if (!event) throw new Error('Expected a pitch event.');
  const snapshot = displayLeagueGame(db, 'live', {
    ...game,
    position: {
      ...game.position,
      fielders: { SS: fielder.id, P: game.home.startingPitcher.id },
      bases: [runner.id, null, null],
    },
    latest: { ...event, fielders: { CF: recent.id } },
  });
  const appearance = snapshot.playerAppearance!;
  for (const id of [
    fielder.id,
    runner.id,
    recent.id,
    game.home.startingPitcher.id,
    game.position.batterId,
  ])
    expect(appearance[id]?.artwork?.customId).toBe(id);
  expect(appearance[unused.id]).toBeUndefined();
});
