import { expect, it } from 'vitest';
import { randomFor } from '#helpers/generation/selection';
import { newQuirkTuning } from '#data/differentiation/new-quirk-tuning';
import { standardRangeFielding } from '#data/simulation/range-fielding';
import { standardV2 } from '#data/simulation/profiles/standard-v2';
import { contactPhysics } from '#data/simulation/profiles/slice1/matchup-tuning';
import { exhibitionFixture } from '#fixtures/exhibition';
import { fieldingQuirks } from '#simulation/differentiation/extended/extended-quirks';
import { resolveRangeFielding } from './range-fielding.ts';

type Quirk = 'starGlove' | 'lazyGlove' | 'shakyHands' | 'airMailer';

function sample(quirk?: Quirk) {
  const { home, away } = exhibitionFixture;
  const player = <T extends typeof home.startingPitcher | (typeof home.lineup)[number]>(value: T): T =>
    fieldingQuirks({
      ...value,
      traits: { ...value.traits, speed: 0, reads: 0 },
      quirks: quirk ? [{ key: quirk, strength: 1 }] : [],
    }, newQuirkTuning);
  const defense = { ...home, startingPitcher: player(home.startingPitcher), lineup: home.lineup.map(player) };
  const contact = { ...standardV2.contact, profiles: {
    ...standardV2.contact.profiles, groundout: { angle: [-9, -9], distance: [0.4, 0.4] },
  } } as const;
  let misplays = 0;
  let outs = 0;
  for (let seed = 0; seed < 2000; seed++) {
    const result = resolveRangeFielding(
      'groundout', { defense, batter: away.lineup[0], firstOccupied: false },
      contact, standardRangeFielding, randomFor(seed, 'geometry'), randomFor(seed, 'fielding'),
      { tuning: contactPhysics, exitSpeed: 88, recheckExtraBase: false, errorIncrease: 0.5,
        throwRandom: randomFor(seed, 'throw'), throwErrorChance: 0.15 },
    );
    misplays += Number(Boolean(result?.contact.fielding?.misplay));
    outs += Number(result?.outcome === 'groundout');
  }
  return { misplays, outs };
}

it('compares defensive quirks against the same neutral ground-ball draws', () => {
  const neutral = sample();
  const star = sample('starGlove');
  const lazy = sample('lazyGlove');
  const shaky = sample('shakyHands');
  const mailer = sample('airMailer');
  expect(star.misplays).toBeLessThan(neutral.misplays);
  expect(lazy.misplays).toBeGreaterThan(neutral.misplays);
  expect(shaky.misplays).toBeGreaterThan(neutral.misplays);
  expect(mailer.misplays).toBeGreaterThan(neutral.misplays);
  expect(star.outs).toBeGreaterThan(neutral.outs);
  expect(lazy.outs).toBeLessThan(neutral.outs);
});
