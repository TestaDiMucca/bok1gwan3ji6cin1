interface ManagerQuirkDefinition {
  readonly key: string;
  readonly conflict?: string;
  readonly strength: readonly [number, number];
  readonly hooks: readonly string[];
}

const entry = <Key extends string>(key: Key, hooks: readonly string[], conflict?: string) => ({
  key,
  hooks,
  ...(conflict && { conflict }),
  strength: [0.5, 1] as const,
});

export const managerQuirkCatalog = [
  // Conserves the bench, reduces steal attempts, and favors intentional walks.
  entry('careful', ['stealing', 'substitutions', 'strategy'], 'risk-appetite'),
  // Increases steal intent and favors aggressive relief-pitcher pinch-hitting.
  entry('risky', ['stealing', 'substitutions', 'strategy'], 'risk-appetite'),
  // Shortens pitcher hooks and rotation leashes while intensifying fatigue and command effects.
  entry('shortLeash', ['pitching', 'staffManagement', 'strategy']),
  // Raises thresholds for discretionary lineup and staff changes.
  entry('passive', ['lineup', 'staffManagement', 'strategy']),
  // Uses qualified season performance in lineup and pitcher decisions.
  entry('wellResearched', ['lineup', 'pitchingResearch', 'strategy']),
  // Can prompt a bounded team talk when players are in poor form.
  entry('noFilter', ['teamwork', 'form']),
  // Raises situational sacrifice-bunt and steal attempt rates.
  entry('smallBaller', ['bunting', 'stealing']),
  // Can prevent a player's Hothead ejection.
  entry('mediator', ['ejections'], 'ejection-response'),
  // Can be ejected after a player's ejection.
  entry('hothead', ['ejections'], 'ejection-response'),
  // Takes more matchup-driven pinch-hit chances and can bat the weakest hitter eighth.
  entry('tinker', ['substitutions', 'lineup']),
  // Does not protect a starter's record bid from discretionary hooks.
  entry('teamFirst', ['pitching']),
  // Slightly raises the chance of a frozen game modifier.
  entry('wildcard', ['modifiers']),
  entry('toxic', ['cohesion', 'form']),
  entry('uniter', ['cohesion', 'form']),
  entry('momentum', ['postgame']),
  entry('regrouping', ['pregame']),
  entry('enforcer', ['cohesion', 'postgame', 'ejection']),
  // Encourages prohibited sign coordination among eligible batters.
  entry('signCoordinator', ['discipline']),
] as const satisfies readonly ManagerQuirkDefinition[];

export type ManagerQuirkKey = (typeof managerQuirkCatalog)[number]['key'];

export const managerQuirkKeys: readonly ManagerQuirkKey[] = managerQuirkCatalog.map(
  ({ key }) => key,
);

export interface ManagerQuirk {
  readonly key: ManagerQuirkKey;
  readonly strength: number;
}

export interface ManagerQuirkTuning {
  /** Prioritizes removing relief pitchers from the batting order when legal. */
  readonly carefulReliefPriority?: boolean;
  readonly smallBaller?: {
    readonly buntAttemptMultiplier: number;
    readonly stealAttemptMultiplier: number;
  };
  readonly mediator?: { readonly ejectionNegationChance: number };
  readonly hothead?: { readonly managerEjectionChance: number };
  readonly tinker?: {
    readonly basePinchHitChance: number;
    readonly pinchHitChanceMultiplier: number;
    readonly fullBenchBonus: number;
    readonly noDhMultiplier: number;
    /** Chance to bat the weakest hitter eighth in a nine-player order. Omission disables it. */
    readonly weakestEighthChance?: number;
  };
  readonly starterProtection?: {
    readonly penultimateInningThresholdBonus: number;
    readonly finalInningThresholdBonus: number;
  };
  readonly wildcard?: { readonly modifierChanceMultiplier: number };
}

const conflictFor = (key: ManagerQuirkKey) =>
  managerQuirkCatalog.find((quirk) => quirk.key === key)?.conflict;

export function managerQuirksConflict(left: ManagerQuirkKey, right: ManagerQuirkKey): boolean {
  const conflict = conflictFor(left);
  return left !== right && conflict !== undefined && conflict === conflictFor(right);
}
