import type { ExhibitionFixture } from '#models/exhibition';
import type { GameEvent, GameResult, TeamBoxScore } from '#models/game-result';

type Credit = (id: string, amount: number) => void;

/** Recorded play only; roles share a single capped exposure for each person. */
export function actualExposures(
  result: GameResult,
  fixture?: ExhibitionFixture,
  events: Iterable<GameEvent> = [],
): ReadonlyMap<string, number> {
  const exposures = new Map<string, number>();
  if (result.forfeit?.countsStats === false) return exposures;
  const credit: Credit = (id, amount) => {
    if (amount > 0) exposures.set(id, Math.min(1, Math.max(exposures.get(id) ?? 0, amount)));
  };
  for (const side of ['away', 'home'] as const) {
    const appearances = new Map<string, number>();
    for (const play of result.plays)
      if (play.batting === side)
        appearances.set(play.batterId, (appearances.get(play.batterId) ?? 0) + 1);
    creditBox(result[side], appearances, credit);
  }
  creditRunners(result, credit);
  if (fixture) creditLegacyOuts(result, fixture, events, credit);
  return exposures;
}

function creditBox(box: TeamBoxScore, appearances: ReadonlyMap<string, number>, credit: Credit) {
  for (const batter of box.batting) {
    const pa =
      box.details?.batting[batter.playerId]?.plateAppearances ??
      appearances.get(batter.playerId) ??
      0;
    credit(batter.playerId, pa / 4);
  }
  for (const pitcher of box.pitchingAppearances ?? []) credit(pitcher.playerId, pitcher.outs / 9);
  const defensive = new Map<string, number>();
  for (const fielder of box.fielding ?? [])
    defensive.set(fielder.playerId, (defensive.get(fielder.playerId) ?? 0) + fielder.outs);
  for (const [id, outs] of defensive) credit(id, outs / 27);
  for (const appearance of box.battingOrder ?? [])
    if (appearance.roles.includes('PR')) credit(appearance.playerId, 0.25);
}

function creditRunners(result: GameResult, credit: Credit) {
  for (const event of result.substitutions ?? [])
    for (const change of event.changes)
      if (change.position === 'PR') credit(change.incomingId, 0.25);
  for (const play of result.runnerPlays ?? []) credit(play.runnerId, 0.25);
  for (const play of result.plays) for (const runner of play.runners) credit(runner.playerId, 0.25);
  for (const incident of result.incidents ?? [])
    for (const action of incident.actions) if (action.from > 0) credit(action.runnerId, 0.25);
}

/** Old scorers omit summaries. Recorded outs and defenders still prove participation. */
function creditLegacyOuts(
  result: GameResult,
  fixture: ExhibitionFixture,
  events: Iterable<GameEvent>,
  credit: Credit,
) {
  const pitching = new Map<string, number>();
  const defense = new Map<string, number>();
  for (const event of events) {
    const side = event.batting === 'away' ? 'home' : 'away';
    const outs = recordedOuts(event);
    if (!outs) continue;
    if (!result[side].pitchingAppearances) {
      const id = event.pitcherId ?? fixture[side].startingPitcher.id;
      pitching.set(id, (pitching.get(id) ?? 0) + outs);
    }
    if (result[side].fielding || event.type === 'automaticOut') continue;
    const ids = recordedFielders(event, fixture[side]);
    for (const id of new Set(ids)) defense.set(id, (defense.get(id) ?? 0) + outs);
  }
  for (const [id, outs] of pitching) credit(id, outs / 9);
  for (const [id, outs] of defense) credit(id, outs / 27);
  if (pitching.size === 0) creditStartingPitchers(result, fixture, credit);
}

function recordedFielders(event: GameEvent, club: ExhibitionFixture['away']): readonly string[] {
  if (event.fielders) return Object.values(event.fielders);
  return [
    ...club.lineup.filter((player) => player.position !== 'DH').map((player) => player.id),
    club.startingPitcher.id,
  ];
}

function creditStartingPitchers(result: GameResult, fixture: ExhibitionFixture, credit: Credit) {
  for (const side of ['away', 'home'] as const)
    if (!result[side].pitchingAppearances)
      credit(fixture[side].startingPitcher.id, result[side].pitching.outs / 9);
}

function recordedOuts(event: GameEvent): number {
  return (
    (event.play?.outsRecorded ?? 0) +
    Number(event.runnerPlay?.outcome === 'caughtStealing') +
    Number(event.type === 'automaticOut')
  );
}
