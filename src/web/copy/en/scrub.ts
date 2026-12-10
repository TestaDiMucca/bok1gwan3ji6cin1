const duration = (seconds: number) =>
  `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ${seconds % 60}s`;
export const scrubCopy = {
  title: 'Scrub League',
  games: 'Games',
  players: 'Players',
  spares: 'Substitutes',
  pool: 'Player pool',
  missingPlayers: (count: number) =>
    `${count} more eligible ${count === 1 ? 'player' : 'players'} needed to start a game.`,
  lineupsReady: 'Lineups ready',
  lineupsIn: (seconds: number) => `Lineups in ${duration(seconds)}`,
  nextIn: (seconds: number) => `Next game in ${duration(seconds)}`,
  noGamesScheduled: 'No games scheduled',
  settings: 'Scrub settings',
  enabled: 'Enabled',
  time: 'Daily time',
  live: 'Live',
  nowPlaying: 'Now playing',
  final: 'Final',
  paused: 'World paused',
  disabled: 'Future games disabled',
  waiting: 'Waiting for the next game',
  skipped: 'Latest scheduled game skipped: fewer than 18 eligible players',
  failed: 'Scrub playback stopped. Retrying the saved game.',
  next: (at: number, zone: string) =>
    `Next game: ${new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(at)} · ${zone}`,
  error: 'Scrub could not be loaded.',
  view: 'View scrub',
  manage: 'Scrub settings',
} as const;
