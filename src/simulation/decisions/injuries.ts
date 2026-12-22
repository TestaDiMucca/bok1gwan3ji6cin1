import { randomFor, randomInteger } from '#helpers/generation/selection';
import type {
  BattingSide,
  GameInjury,
  GamePitchEvent,
  GameResult,
  PitchKind,
} from '#models/game-result';
import type { InjuryTuning } from '#simulation/models/injury-tuning';

type Participant = Pick<GameInjury, 'side' | 'playerId' | 'role'>;

export function createInjuryLog(
  seed: number,
  tuning?: InjuryTuning,
  register?: (injury: GameInjury) => void,
  fatigueChance?: (side: BattingSide, kind: PitchKind, quirksEnabled: boolean) => number,
  durationFactor?: (playerId: string) => number,
  quirksEnabled = false,
) {
  const history: GameInjury[] = [];
  const injured = new Set<string>();
  const duration = (games: number, id: string) => Math.ceil(games * (durationFactor?.(id) ?? 1));

  function record(
    event: GamePitchEvent,
    endedHalf: boolean,
    afterPlateAppearances: number,
  ): GamePitchEvent {
    const base = recordBase(event, endedHalf, afterPlateAppearances);
    if (!tuning || !fatigueChance || !event.pitcherId || injured.has(event.pitcherId)) return base;
    const side = event.batting === 'away' ? 'home' : 'away';
    const random = randomFor(
      seed,
      `${event.sequence}/fatigue-injury-v1/${side}/${event.pitcherId}`,
    );
    if (random() >= fatigueChance(side, event.pitch.kind, quirksEnabled)) return base;
    const injury: GameInjury = {
      side,
      playerId: event.pitcherId,
      role: 'pitcher',
      sequence: event.sequence,
      inning: event.inning,
      batting: event.batting,
      afterPlateAppearances,
      gamesOut: duration(randomInteger(random, ...tuning.pitcher.gamesOut), event.pitcherId),
    };
    injured.add(injury.playerId);
    history.push(injury);
    register?.(injury);
    return { ...base, injuries: [...(base.injuries ?? []), injury] };
  }

  function recordBase(
    event: GamePitchEvent,
    endedHalf: boolean,
    afterPlateAppearances: number,
  ): GamePitchEvent {
    if (!tuning) return event;
    for (const participant of participants(event, endedHalf)) {
      const { side, playerId, role } = participant;
      if (injured.has(playerId)) continue;
      const { chance, gamesOut } = tuning[role];
      const random = randomFor(seed, `${event.sequence}/injury-v1/${side}/${role}/${playerId}`);
      if (random() >= chance) continue;
      const injury = {
        ...participant,
        sequence: event.sequence,
        inning: event.inning,
        batting: event.batting,
        afterPlateAppearances,
        gamesOut: duration(randomInteger(random, ...gamesOut), playerId),
      };
      injured.add(playerId);
      history.push(injury);
      register?.(injury);
      return { ...event, injuries: [injury] };
    }
    return event;
  }

  function summary(): Pick<GameResult, 'injuries'> {
    return history.length ? { injuries: [...history] } : {};
  }

  return { record, summary };
}

function participants(event: GamePitchEvent, endedHalf: boolean): Participant[] {
  const { batting, play, pitcherId } = event;
  if (!play && !endedHalf) return [];
  const defense = batting === 'away' ? 'home' : 'away';
  const candidates: Participant[] = [];
  if (pitcherId) candidates.push({ side: defense, playerId: pitcherId, role: 'pitcher' });
  if (play) candidates.push({ side: batting, playerId: event.batterId, role: 'batter' });
  for (const playerId of runnersOnPlay(event))
    candidates.push({ side: batting, playerId, role: 'runner' });
  return [...candidates, ...fieldersOnPlay(event, defense)];
}

function runnersOnPlay({ play, runnerPlay }: GamePitchEvent) {
  const runners =
    play?.runners.filter(({ from }) => from > 0).map(({ playerId }) => playerId) ??
    (runnerPlay ? [runnerPlay.runnerId] : []);
  return new Set(runners);
}

function fieldersOnPlay(
  { play, runnerPlay, fielders }: GamePitchEvent,
  side: BattingSide,
): Participant[] {
  const touches = play?.defense ?? runnerPlay?.defense ?? [];
  const positions = new Set(touches.map(({ fielder }) => fielder));
  if (play?.outcome === 'strikeout') positions.add('C');
  const candidates: Participant[] = [];
  for (const position of positions) {
    const playerId = fielders?.[position];
    if (position !== 'P' && playerId) candidates.push({ side, playerId, role: 'fielder' });
  }
  return candidates;
}
