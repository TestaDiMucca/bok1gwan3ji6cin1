import type {
  BattingSide,
  Count,
  GameEvent,
  IncidentDetail,
  PitchEvent,
  PitchKind,
  PitchOutcome,
  PlateAppearanceEvent,
  PlayOutcome,
  RunnerPlayEvent,
} from '#models/game-result';

export const baseballCopy = {
  bases: {
    first: { short: 'First', name: 'first' },
    second: { short: 'Second', name: 'second' },
    third: { short: 'Third', name: 'third' },
  },
  basesEmpty: 'Bases empty',
  runnersOn: (bases: string) => `Runners on ${bases}`,
  baseTitle: (base: string, runner?: string) =>
    runner ? `${base} base · ${runner}` : `${base} base`,
  retiredRunner: (name: string) => `${name} · out`,
  backingUp: 'Backing up the play',
  droppedInfieldFly: 'Infield fly · dropped',
  fieldedOut: (outcome: string, fielders: string) => `${outcome} to ${fielders}`,
  fieldingError: (fielder: string) => `Reached on an error by ${fielder}`,
  forceOut: (outcome: string, fielders: string, runner?: string) =>
    `${outcome} · ${fielders}${runner ? ` · ${runner} out` : ''}`,
  halfInning: (side: BattingSide, inning: number) =>
    side === 'away' ? `Top of inning ${inning}` : `Bottom of inning ${inning}`,
  halfInningShort: (side: BattingSide, inning: number) =>
    side === 'away' ? `TOP ${inning}` : `BOT ${inning}`,
  count: ({ balls, strikes }: Count) =>
    `Count ${balls} ${balls === 1 ? 'ball' : 'balls'}, ${strikes} ${strikes === 1 ? 'strike' : 'strikes'}`,
  outs: (outs: number) => `${outs} ${outs === 1 ? 'out' : 'outs'}`,
  multiRunHomer: (runs: number) => (runs === 4 ? 'Grand slam' : `${runs}R home run`),
  calledStrikeout: 'Called strikeout',
  swingingStrikeout: 'Swinging strikeout',
  pitchSpeed: (velocity: number) => `${velocity.toFixed(1)} mph`,
  intentionalBall: 'Intentional Ball',
  intentionalWalk: 'Intentional walk',
  buntShown: 'Bunt shown',
  pitchDescription: (pitch: PitchEvent) =>
    `${pitchLabels[pitch.kind]} · ${baseballCopy.pitchSpeed(pitch.velocity)} · ${pitch.intentional ? baseballCopy.intentionalBall : pitchOutcomeLabels[pitch.outcome]}`,
} as const;

export const playLabels: Record<PlayOutcome, string> = {
  walk: 'Walk',
  strikeout: 'Strikeout',
  groundout: 'Groundout',
  lineout: 'Lineout',
  flyout: 'Flyout',
  popout: 'Popout',
  foulOut: 'Foul ball caught',
  infieldFly: 'Infield fly',
  fieldersChoice: 'Fielder’s choice',
  doublePlay: 'Double play',
  triplePlay: 'Triple play',
  single: 'Single',
  double: 'Double',
  triple: 'Triple',
  homeRun: 'Home run',
  hitByPitch: 'Hit by pitch',
  sacrificeFly: 'Sacrifice fly',
  batterInterference: 'Batter interference',
  catcherInterference: 'Catcher interference',
  sacrificeBunt: 'Sacrifice bunt',
  reachedOnError: 'Reached on error',
};

const baseNames = { 1: 'first', 2: 'second', 3: 'third', 4: 'home' } as const;

export function advanceLabel(base: keyof typeof baseNames) {
  return base === 4 ? 'Runner scores' : `Runner advances to ${baseNames[base]}`;
}

export function playLabel({
  outcome,
  actions,
  defense,
  contact,
  intentionalWalk,
}: PlateAppearanceEvent): string {
  if (outcome === 'walk' && intentionalWalk) return baseballCopy.intentionalWalk;
  if (outcome === 'infieldFly' && contact?.infieldFlyDropped) return baseballCopy.droppedInfieldFly;
  if (outcome !== 'fieldersChoice') return playLabels[outcome];
  const force = actions?.find((action) => action.type === 'out' && action.kind === 'force');
  const target = defense.find(({ retires }) => retires)?.at;
  if (force?.type === 'out') return `Force out at ${baseNames[force.base]}`;
  if (!actions && target?.kind === 'base') return `Force out at ${baseNames[target.base]}`;
  return playLabels[outcome];
}

export function plateAppearanceLabel(play: PlateAppearanceEvent): string {
  const finalPitch = play.pitches.at(-1);
  if (play.outcome === 'strikeout' && finalPitch?.outcome === 'calledStrike')
    return baseballCopy.calledStrikeout;
  if (play.outcome === 'strikeout' && finalPitch?.outcome === 'swingingStrike')
    return baseballCopy.swingingStrikeout;
  return playLabel(play);
}

export function runnerPlayLabel({ outcome, to, thrown }: RunnerPlayEvent): string {
  const base = baseNames[to];
  if (outcome === 'caughtStealing') return `Caught stealing ${base}`;
  return thrown ? `Stole ${base}` : `Stole ${base} without a throw`;
}

export const pitchLabels: Record<PitchKind, string> = {
  knuckleball: 'Knuckleball',
  fastball: 'Fastball',
  slider: 'Slider',
  curveball: 'Curveball',
  changeup: 'Changeup',
  sinker: 'Sinker',
  cutter: 'Cutter',
  sweeper: 'Sweeper',
  eephus: 'Eephus',
};

export const pitchOutcomeLabels: Record<PitchOutcome, string> = {
  ball: 'Ball',
  calledStrike: 'Called strike',
  swingingStrike: 'Swinging strike',
  foul: 'Foul',
  foulBunt: 'Foul bunt',
  foulTip: 'Foul tip',
  inPlay: 'In play',
  hitByPitch: 'Hit by pitch',
};

const hitOutcomes = new Set<PlayOutcome>(['single', 'double', 'triple', 'homeRun']);

/** One-word summary of a completed plate appearance, or undefined when the pitch label says it all. */
export function plateAppearanceResultLabel(outcome: PlayOutcome): string | undefined {
  if (outcome === 'hitByPitch') return undefined;
  if (hitOutcomes.has(outcome)) return 'hit';
  if (outcome === 'walk') return 'walk';
  if (outcome === 'reachedOnError') return 'error';
  if (outcome === 'fieldersChoice') return 'safe';
  return 'out';
}

export function fieldPlayLabel(event: GameEvent): string | undefined {
  if (event.incident) return incidentLabel(event.incident);
  if (event.runnerPlay) return runnerPlayLabel(event.runnerPlay);
  const { play } = event;
  if (!play) return undefined;
  const runs = play.scoredPlayerIds.length;
  if (play.outcome === 'homeRun' && runs > 1) return baseballCopy.multiRunHomer(runs);
  return playLabel(play);
}

export function incidentLabel(incident: IncidentDetail): string {
  if (incident.kind === 'obstruction') return 'Obstruction at home';
  if (incident.kind === 'pickoff')
    return incident.actions.some((action) => action.type === 'out')
      ? 'Runner picked off'
      : 'Pickoff attempt';
  if (incident.kind === 'uncaughtThirdStrike')
    return incident.batterReached
      ? 'Uncaught third strike · batter reaches'
      : 'Uncaught third strike';
  if (incident.kind === 'stealHome')
    return incident.actions.some((action) => action.type === 'out')
      ? 'Caught stealing home'
      : 'Steal of home';
  return (
    {
      pickoffError: 'Pickoff throwing error',
      balk: 'Balk',
      wildPitch: 'Wild pitch',
      passedBall: 'Passed ball',
    } as const
  )[incident.kind];
}
