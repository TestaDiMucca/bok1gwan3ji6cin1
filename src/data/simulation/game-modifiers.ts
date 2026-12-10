import type { GameModifierPolicy } from '#models/game-modifiers';
/** Controls rare conditions and their impact; ordinary game tuning stays unchanged. */
export const gameModifierPolicy = {
  id: 'game-modifiers-v1',
  chance: 0.1,
  choices: [
    {
      kind: 'pitchingDuel',
      weight: 1,
      effects: { whiffScale: 1.75, hitScale: 0.8, commandShift: 0.2, zoneShift: 0.04 },
    },
    { kind: 'slugfest', weight: 1, effects: { contactScale: 1.1, hitScale: 1.35 } },
    {
      kind: 'marathon',
      weight: 1,
      effects: {
        contactScale: 1.1,
        hitScale: 1.2,
        whiffScale: 0.75,
        commandShift: -0.15,
        zoneShift: -0.025,
      },
    },
    { kind: 'luckyBatter', weight: 2, effects: { contactScale: 4 } },
    { kind: 'luckyPitcher', weight: 1, effects: { whiffScale: 4 } },
    { kind: 'windyDay', weight: 2, effects: { airCarry: 1.15 } },
    { kind: 'rainyDay', weight: 2, effects: { airCarry: 0.85 } },
  ],
} as const satisfies GameModifierPolicy;
