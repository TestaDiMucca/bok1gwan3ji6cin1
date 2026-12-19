import type { FrontOfficeQuirkDefinition, FrontOfficeQuirkKey } from './front-office.ts';

const definition = (
  key: FrontOfficeQuirkKey,
  hooks: FrontOfficeQuirkDefinition['hooks'],
  conflict?: FrontOfficeQuirkKey,
): FrontOfficeQuirkDefinition => ({ key, hooks, conflict, strength: [0.25, 1] });

export const frontOfficeQuirkCatalog: readonly FrontOfficeQuirkDefinition[] = [
  definition('stingy', ['salary'], 'bigSpender'),
  definition('bigSpender', ['salary'], 'stingy'),
  definition('cashCow', ['candidate', 'salary'], 'contender'),
  definition('homegrown', ['candidate', 'need']),
  definition('bargainHunter', ['candidate', 'salary'], 'cashCow'),
  definition('contender', ['candidate'], 'cashCow'),
  definition('depthFirst', ['need']),
  definition('secondChances', ['eligibility', 'renewal']),
  // Adjust candidate and renewal rankings using roster fit.
  definition('cohesion', ['candidate', 'renewal']),
];

export function frontOfficeQuirksConflict(a: FrontOfficeQuirkKey, b: FrontOfficeQuirkKey) {
  return (
    frontOfficeQuirkCatalog.find(({ key }) => key === a)?.conflict === b ||
    frontOfficeQuirkCatalog.find(({ key }) => key === b)?.conflict === a
  );
}
