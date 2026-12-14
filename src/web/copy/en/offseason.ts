export const offseasonCopy = {
  title: 'Offseason',
  pause: 'Pause market',
  resume: 'Resume market',
  advance: 'Advance one round',
  retryRepair: 'Retry roster repair',
  paused: 'Paused',
  worldPaused: 'World paused',
  advancing: 'Advancing round',
  phases: {
    renewing: 'Exclusive renewals',
    market: 'Free agency',
    repair: 'Roster repair',
    ready: 'Ready to publish',
    published: 'Published',
  },
  round: (round: number, total: number) => `Round ${round} of ${total}`,
} as const;
