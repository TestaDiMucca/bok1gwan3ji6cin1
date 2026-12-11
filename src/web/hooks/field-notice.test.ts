import { expect, it } from 'vitest';
import { exhibitionFixture } from '#fixtures/exhibition';
import type { GamePitchEvent, PitchOutcome, PlayOutcome } from '#models/game-result';
import type { ToastNotice } from '#components/ui/inline-toast';
import { fieldNotice } from './field-notice.ts';

function noticeText(notice?: ToastNotice) {
  if (!notice) return undefined;
  return 'message' in notice ? notice.message : notice.lines.map(({ text }) => text).join(' · ');
}

function plateAppearance(outcome: PlayOutcome, pitchOutcome: PitchOutcome): GamePitchEvent {
  const pitch = {
    kind: 'fastball' as const,
    velocity: 90,
    x: 0,
    y: 0,
    outcome: pitchOutcome,
    countBefore: { balls: 0, strikes: 2 },
  };
  return {
    sequence: 1,
    inning: 1,
    batting: 'away',
    batterId: exhibitionFixture.away.lineup[0].id,
    pitch,
    play: {
      inning: 1,
      batting: 'away',
      batterId: exhibitionFixture.away.lineup[0].id,
      outcome,
      outsRecorded: 1,
      scoredPlayerIds: [],
      pitches: [pitch],
      runners: [],
      defense: [],
    },
  };
}

it('announces called and swinging strikeouts and other plate appearance outcomes', () => {
  expect(
    noticeText(fieldNotice([plateAppearance('strikeout', 'calledStrike')], exhibitionFixture)),
  ).toBe('Called strikeout');
  expect(
    noticeText(fieldNotice([plateAppearance('strikeout', 'swingingStrike')], exhibitionFixture)),
  ).toBe('Swinging strikeout');
  expect(noticeText(fieldNotice([plateAppearance('walk', 'ball')], exhibitionFixture))).toBe(
    'Walk',
  );
});
