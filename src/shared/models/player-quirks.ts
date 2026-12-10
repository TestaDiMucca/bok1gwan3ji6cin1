import type { PlayerQuirkKey } from '#models/differentiation';

interface QuirkDefinition {
  readonly key: PlayerQuirkKey;
  readonly role?: 'batter' | 'pitcher';
  readonly conflict?: string;
  readonly strength: readonly [number, number];
  readonly hooks: readonly string[];
}

const entry = (
  key: PlayerQuirkKey,
  /** List of game situations where this quirk is relevant. */
  hooks: readonly string[],
  /** Controls what type of player can have this quirk. */
  role?: QuirkDefinition['role'],
  /** Key for resolving conflicts with other quirks. */
  conflict?: string,
): QuirkDefinition => ({ key, hooks, role, conflict, strength: [0.35, 1] });

export const playerQuirkCatalog: readonly QuirkDefinition[] = [
  entry('homesick', ['form']),
  entry('superUtility', ['fielding'], 'batter'),
  entry('lifeOfParty', ['postgame']),
  entry('videoRoomHermit', ['matchup']),
  entry('lockerRoomCoach', ['teamwork']),
  entry('postseasonHero', ['postseason']),
  entry('helplessFlailing', ['batting'], 'pitcher'),
  entry('airMailer', ['throwing']),
  entry('shakyHands', ['fielding']),
  entry('streaky', ['form']),
  entry('leader', ['postgame']),
  entry('hotStarter', ['opening'], undefined, 'opening'),
  entry('lateStarter', ['opening'], undefined, 'opening'),
  entry('clutch', ['risp'], undefined, 'risp'),
  entry('choker', ['risp'], undefined, 'risp'),
  entry('workhorse', ['generation', 'workload']),
  entry('arrogant', ['risk']),
  entry('desperate', ['risk']),
  entry('flamethrower', ['generation', 'pitchUsage'], 'pitcher'),
  entry('patient', ['generation', 'takes', 'pacing']),
  entry('jealousy', ['pregame']),
  entry('finesse', ['generation', 'contact', 'bunt', 'command']),
  entry('defensiveSpecialist', ['generation', 'fielding'], 'batter'),
  entry('fullTwp', ['generation', 'secondaryRole']),
  entry('kbSpecialist', ['generation', 'pitchUsage'], 'pitcher'),
  { key: 'loveForTheGame', strength: [0, 0], hooks: [] },
];
