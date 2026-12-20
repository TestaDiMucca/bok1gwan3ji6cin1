import type { PitchOutcome, PlateAppearanceEvent } from '#models/game-result';
import type { plateAppearanceCredits } from '#simulation/scoring/plate-appearance-credits';

export function emptyPitching() {
  return { outs: 0, hits: 0, runs: 0, walks: 0, strikeouts: 0, pitches: 0 };
}

export function emptyPitchingDetails() {
  return { strikes: 0, battersFaced: 0, homeRunsAllowed: 0, groundOuts: 0, airOuts: 0 };
}

export function recordPitchCredits(
  pitching: ReturnType<typeof emptyPitching>,
  details: ReturnType<typeof emptyPitchingDetails>,
  outcome: PitchOutcome,
) {
  pitching.pitches++;
  details.strikes += Number(outcome !== 'ball' && outcome !== 'hitByPitch');
}

const airOutcomes = new Set([
  'flyout',
  'lineout',
  'popout',
  'foulOut',
  'infieldFly',
  'sacrificeFly',
]);

export function recordPitchingCredits(
  pitching: ReturnType<typeof emptyPitching>,
  details: ReturnType<typeof emptyPitchingDetails>,
  { outcome, outsRecorded, contact, liveBallRulings }: PlateAppearanceEvent,
  { hits, walks, strikeouts }: ReturnType<typeof plateAppearanceCredits>,
) {
  pitching.outs += outsRecorded;
  pitching.hits += hits;
  pitching.walks += walks;
  pitching.strikeouts += strikeouts;
  details.battersFaced++;
  details.homeRunsAllowed += Number(outcome === 'homeRun');
  const airMultiple = Boolean(
    liveBallRulings &&
    contact &&
    contact.kind !== 'groundBall' &&
    (outcome === 'doublePlay' || outcome === 'triplePlay'),
  );
  if (
    !airMultiple &&
    (outcome === 'groundout' ||
      outcome === 'doublePlay' ||
      outcome === 'triplePlay' ||
      outcome === 'sacrificeBunt' ||
      (outcome === 'fieldersChoice' && contact?.kind === 'groundBall'))
  ) {
    details.groundOuts += Number(outsRecorded > 0);
  }
  if (airMultiple || airOutcomes.has(outcome)) details.airOuts += outsRecorded;
}
