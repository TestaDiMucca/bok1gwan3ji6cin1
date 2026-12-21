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
  // Improves form when the player is on the home team.
  entry('homesick', ['form']),
  // Allows a batter to cover more defensive positions with a small fielding penalty.
  entry('superUtility', ['fielding'], 'batter'),
  // Helps teammates recover from slumps after wins, with a postgame injury risk.
  entry('lifeOfParty', ['postgame']),
  // Improves preparation for the starter but worsens performance against replacements.
  entry('videoRoomHermit', ['matchup']),
  // Can inspire teammates or briefly improve their awareness.
  entry('lockerRoomCoach', ['teamwork']),
  // Strengthens performance boosts in the postseason.
  entry('postseasonHero', ['postseason']),
  // Reduces contact when a pitcher bats.
  entry('helplessFlailing', ['batting'], 'pitcher'),
  // Increases the chance of a poor defensive throw.
  entry('airMailer', ['throwing']),
  // Increases the chance of a fielding error.
  entry('shakyHands', ['fielding']),
  // Makes hot and cold streaks more likely.
  entry('streaky', ['form']),
  // Helps teammates end cold streaks after games.
  entry('leader', ['postgame']),
  // Improves performance early in the season.
  entry('hotStarter', ['opening'], undefined, 'opening'),
  // Reduces performance early in the season.
  entry('lateStarter', ['opening'], undefined, 'opening'),
  // Improves performance with runners in scoring position.
  entry('clutch', ['risp'], undefined, 'risp'),
  // Reduces performance with runners in scoring position.
  entry('choker', ['risp'], undefined, 'risp'),
  // Reduces workload injury risk and improves generated pitcher stamina.
  entry('workhorse', ['generation', 'workload']),
  // Increases risk-taking when the player is performing well.
  entry('arrogant', ['risk']),
  // Increases risk-taking when the player is performing poorly.
  entry('desperate', ['risk']),
  // Favors fastballs and increases generated pitcher velocity.
  entry('flamethrower', ['generation', 'pitchUsage'], 'pitcher'),
  // Reduces swinging, especially at pitches outside the strike zone.
  entry('patient', ['generation', 'takes', 'pacing']),
  // Can make a player more aggressive when teammates outperform them.
  entry('jealousy', ['pregame']),
  // Favors contact and bunting; pitchers throw slower and induce weaker contact.
  entry('finesse', ['generation', 'contact', 'bunt', 'command']),
  // Favors fielding over hitting for generated players.
  entry('defensiveSpecialist', ['generation', 'fielding'], 'batter'),
  // Gives a player a secondary pitching or batting role.
  entry('fullTwp', ['generation', 'secondaryRole']),
  // Favors the knuckleball and gives generated pitchers a knuckleball repertoire.
  entry('kbSpecialist', ['generation', 'pitchUsage'], 'pitcher'),
  entry('hothead', ['ejection']),
  entry('momentum', ['previousGame']),
  // Reduces generated ratings and can grant a hot streak after a game.
  entry('journeyman', ['generation', 'postgame'], undefined, 'naturalTalent'),
  // Raises generated ratings and can grant a cold streak to players on losing teams.
  entry('bornNatural', ['generation', 'postgame'], undefined, 'naturalTalent'),
  // Favors offers from the player's previous club during offseason negotiations.
  entry('loyal', ['offseason']),
  // Can change a player's fielding position in Moon and Earth leagues or trigger a Sun-tier streak.
  entry('experimental', ['lineup', 'postgame']),
  // Improves speed and contact at the cost of power.
  entry('bullet', ['generation', 'stealing', 'fielding']),
  entry('lazyGlove', ['fielding']),
  entry('starGlove', ['fielding']),
  entry('overconfident', ['form']),
  entry('social', ['postgame']),
  entry('resilient', ['postgame']),
  entry('goBig', ['batting'], 'batter'),
  entry('toxic', ['cohesion', 'offseason']),
  entry('diligence', ['readiness']),
  entry('sloth', ['batting', 'running']),
  entry('distracted', ['civic']),
  entry('flaunter', ['civic']),
  entry('overexertion', ['form', 'workload']),
  entry('prankster', ['postgame', 'offseason']),
  entry('inconsistent', ['form']),
  entry('lustful', ['civic']),
  entry('volatile', ['ejection']),
  entry('jitters', ['risp', 'command'], 'pitcher', 'rispCommand'),
  entry('longWindup', ['stealing'], 'pitcher'),
  entry('shutdown', ['risp', 'command'], 'pitcher', 'rispCommand'),
  entry('downer', ['postgame']),
  // Can lose focus while fielding, throwing, or returning on a pickoff.
  entry('lapsing', ['fielding', 'throwing', 'running']),
  // Has no gameplay effect.
  { key: 'loveForTheGame', strength: [0, 0], hooks: [] },
];

const conflictingPairs: readonly (readonly [PlayerQuirkKey, PlayerQuirkKey])[] = [
  ['lazyGlove', 'bullet'],
  ['lazyGlove', 'superUtility'],
  ['lazyGlove', 'starGlove'],
  ['inconsistent', 'streaky'],
  ['sloth', 'diligence'],
];

export function playerQuirksConflict(left: PlayerQuirkKey, right: PlayerQuirkKey): boolean {
  if (left === right) return true;
  const a =
    playerQuirkCatalog.find(({ key }) => key === left)?.conflict ??
    playerQuirkCatalog.find(({ key }) => key === left)?.key;
  const b =
    playerQuirkCatalog.find(({ key }) => key === right)?.conflict ??
    playerQuirkCatalog.find(({ key }) => key === right)?.key;
  return (
    a === b ||
    conflictingPairs.some(([x, y]) => (x === left && y === right) || (x === right && y === left))
  );
}
