export interface MercyRule {
  readonly runsAhead: number;
  readonly afterInning: number;
  readonly postseason: boolean;
}

export type DefensiveAlignmentRule = 'standard' | 'small-shifts';

export function minimumNoHitterOuts(regulationInnings: number): number {
  return regulationInnings * 3;
}

export function assertLineupRuleCompatibility(rules: {
  readonly designatedHitter: boolean;
  readonly generalDesignatedHitter?: boolean;
  readonly continuousBattingOrder?: boolean;
}) {
  if (rules.generalDesignatedHitter && !rules.designatedHitter)
    throw new Error('General DH rules require the designated hitter.');
  if (rules.continuousBattingOrder && (rules.designatedHitter || rules.generalDesignatedHitter))
    throw new Error('Continuous batting order cannot be combined with a designated hitter.');
}
