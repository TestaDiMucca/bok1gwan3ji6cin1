import type { LeagueRules } from '#models/league/league';
import type { LeagueClass } from '#models/league/classification';
import { invalid, object } from '#server/application/management/errors';

export function parseLeagueRules(value: unknown, classification: LeagueClass): LeagueRules {
  const rules = object(value);
  const regulationInnings = rules.regulationInnings ?? 9;
  if (
    typeof regulationInnings !== 'number' ||
    !Number.isSafeInteger(regulationInnings) ||
    (classification === 'moon'
      ? regulationInnings !== 7 && regulationInnings !== 9
      : regulationInnings !== 9)
  )
    invalid(
      classification === 'moon'
        ? 'Choose 7 or 9 regulation innings for a Moon league.'
        : 'Sun and Earth leagues must use 9 regulation innings.',
    );
  const emergencyPitchingMargin = rules.emergencyPitchingMargin ?? 8;
  if (
    typeof emergencyPitchingMargin !== 'number' ||
    !Number.isSafeInteger(emergencyPitchingMargin) ||
    emergencyPitchingMargin < 1 ||
    emergencyPitchingMargin > 30
  )
    invalid('Choose an emergency pitching margin between 1 and 30 runs.');
  const mercyRule = parseMercyRule(rules.mercyRule, classification, regulationInnings);
  const defensiveAlignment = parseDefensiveAlignment(rules.defensiveAlignment);
  const generalDesignatedHitter = optionalMoonFlag(
    rules.generalDesignatedHitter,
    classification,
    'General DH rules are available only in Moon leagues.',
  );
  const continuousBattingOrder = optionalMoonFlag(
    rules.continuousBattingOrder,
    classification,
    'Continuous batting order is available only in Moon leagues.',
  );
  const designatedHitter = flag(rules.designatedHitter);
  const allStarGame = flag(rules.allStarGame ?? false);
  validateHitterRules(designatedHitter, generalDesignatedHitter, continuousBattingOrder);
  return {
    regulationInnings,
    ...(defensiveAlignment && { defensiveAlignment }),
    designatedHitter,
    ...(allStarGame && { allStarGame: true }),
    regularSeasonAutomaticRunner: flag(rules.regularSeasonAutomaticRunner),
    postseasonAutomaticRunner: flag(rules.postseasonAutomaticRunner),
    emergencyPitchingMargin,
    ...(mercyRule && { mercyRule }),
    ...(generalDesignatedHitter && { generalDesignatedHitter: true }),
    ...(continuousBattingOrder && { continuousBattingOrder: true }),
  };
}

function parseDefensiveAlignment(value: unknown) {
  if (value === undefined || value === 'standard' || value === 'small-shifts') return value;
  invalid('Choose standard positioning or small defensive shifts.');
}

function validateHitterRules(designated: boolean, general: boolean, continuous: boolean) {
  if (general && !designated) invalid('General DH rules require the designated hitter.');
  if (continuous && designated)
    invalid('Continuous batting order cannot be combined with a designated hitter.');
}

function optionalMoonFlag(value: unknown, classification: LeagueClass, message: string) {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') invalid('Choose a value for each playing rule.');
  if (value && classification !== 'moon') invalid(message);
  return value;
}

function parseMercyRule(value: unknown, classification: LeagueClass, regulationInnings: number) {
  if (value === undefined || value === null) return undefined;
  if (classification !== 'moon') invalid('Mercy rules are available only in Moon leagues.');
  const rules = object(value);
  const { runsAhead, afterInning, postseason } = rules;
  if (
    typeof runsAhead !== 'number' ||
    !Number.isSafeInteger(runsAhead) ||
    runsAhead < 1 ||
    runsAhead > 30
  )
    invalid('Choose a mercy-rule margin between 1 and 30 runs.');
  if (
    typeof afterInning !== 'number' ||
    !Number.isSafeInteger(afterInning) ||
    afterInning < 1 ||
    afterInning > regulationInnings
  )
    invalid('Choose a mercy-rule inning within the regulation length.');
  if (typeof postseason !== 'boolean') invalid('Choose whether mercy rules apply in postseason.');
  return { runsAhead, afterInning, postseason };
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid('Choose a value for each playing rule.');
  return value;
}
