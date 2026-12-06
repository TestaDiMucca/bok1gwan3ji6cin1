import type { BattingSide, Count, PitchEvent, PitchKind, PitchOutcome, PlayOutcome } from '#models/game-result';

export const baseballCopy = {
  bases: {
    first: { short: 'First', name: 'first' },
    second: { short: 'Second', name: 'second' },
    third: { short: 'Third', name: 'third' },
  },
  basesEmpty: 'Bases empty',
  runnersOn: (bases: string) => `Runners on ${bases}`,
  baseTitle: (base: string, runner?: string) => runner ? `${base} base · ${runner}` : `${base} base`,
  retiredRunner: (name: string) => `${name} · out`,
  fieldedOut: (outcome: string, fielders: string) => `${outcome} to ${fielders}`,
  forceOut: (outcome: string, fielders: string, runner?: string) =>
    `${outcome} · ${fielders}${runner ? ` · ${runner} out` : ''}`,
  halfInning: (side: BattingSide, inning: number) => side === 'away' ? `Top of inning ${inning}` : `Bottom of inning ${inning}`,
  halfInningShort: (side: BattingSide, inning: number) => side === 'away' ? `TOP ${inning}` : `BOT ${inning}`,
  count: ({ balls, strikes }: Count) => `Count ${balls} ${balls === 1 ? 'ball' : 'balls'}, ${strikes} ${strikes === 1 ? 'strike' : 'strikes'}`,
  outs: (outs: number) => `${outs} ${outs === 1 ? 'out' : 'outs'}`,
  pitchSpeed: (velocity: number) => `${velocity} mph`,
  pitchDescription: (pitch: PitchEvent) => `${pitchLabels[pitch.kind]} · ${baseballCopy.pitchSpeed(pitch.velocity)} · ${pitchOutcomeLabels[pitch.outcome]}`,
} as const;

export const playLabels: Record<PlayOutcome, string> = {
  walk: 'Walk', strikeout: 'Strikeout', groundout: 'Groundout', lineout: 'Lineout', flyout: 'Flyout', popout: 'Popout',
  fieldersChoice: 'Force out at second',
  single: 'Single', double: 'Double', triple: 'Triple', homeRun: 'Home run',
};

export const pitchLabels: Record<PitchKind, string> = {
  fastball: 'Fastball', slider: 'Slider', curveball: 'Curveball', changeup: 'Changeup',
};

export const pitchOutcomeLabels: Record<PitchOutcome, string> = {
  ball: 'Ball', calledStrike: 'Called strike', swingingStrike: 'Swinging strike', foul: 'Foul', inPlay: 'In play',
};
