import type { GamePosition, PlayAction, PlayOutcome } from '#models/game-result';

type Bases = GamePosition['bases'];
export type RunnerResponsibility = ReadonlyMap<string, string>;

export interface ResponsibilityPlay {
  readonly pitcherId: string;
  readonly batterId: string;
  readonly outcome: PlayOutcome;
  readonly basesBefore: Bases;
  readonly basesAfter: Bases;
  readonly scoredPlayerIds: readonly string[];
  readonly actions?: readonly PlayAction[];
}

export function pitcherResponsibilityAfterPlay(
  previous: RunnerResponsibility,
  play: ResponsibilityPlay,
) {
  const { pitcherId, batterId, outcome, actions, scoredPlayerIds } = play;
  const onBase = leadRunners(play.basesAfter);
  const runners = [...scoredPlayerIds, ...onBase];
  const owner = (playerId: string) =>
    playerId === batterId ? pitcherId : ownerOf(previous, playerId);
  // On a fielder's choice, predecessor liability follows the remaining queue
  // of runners in scoring order (Rule 9.16(g)). It need not go to the batter.
  const keepInherited =
    outcome === 'fieldersChoice' &&
    actions?.some((action) => action.type === 'out' && action.kind === 'force');
  const charges = keepInherited
    ? [...leadRunners(play.basesBefore).map(owner), pitcherId]
    : runners.map(owner);
  return {
    onBase: new Map(onBase.map((id, index) => [id, charges[scoredPlayerIds.length + index]])),
    scored: new Map(scoredPlayerIds.map((id, index) => [id, charges[index]])),
  };
}

export function replaceResponsibleRunner(
  previous: RunnerResponsibility,
  outgoing: string,
  incoming: string,
): RunnerResponsibility {
  if (!previous.has(outgoing)) return previous;
  const active = new Map(previous);
  active.set(incoming, ownerOf(active, outgoing));
  active.delete(outgoing);
  return active;
}

export function retireResponsibleRunner(
  previous: RunnerResponsibility,
  runnerId: string,
): RunnerResponsibility {
  const active = new Map(previous);
  active.delete(runnerId);
  return active;
}

function leadRunners([first, second, third]: Bases) {
  return [third, second, first].filter((id): id is string => id !== null);
}

function ownerOf(runners: RunnerResponsibility, id: string): string {
  const pitcherId = runners.get(id);
  if (!pitcherId) throw new Error(`Missing pitching responsibility for runner ${id}.`);
  return pitcherId;
}
