export const adminCopy = {
  tools: 'Tools',
  otherTools: 'Other tools',
  clubColors: 'Club colors',
  clubColorsHelp: 'Generate new primary and secondary colors for every club.',
  regenerateClubColors: 'Regenerate club colors',
  confirmClubColors: 'Replace the current colors of every club?',
  updatedClubColors: (count: number) => `Regenerated colors for ${count} clubs.`,
  playback: 'Playback settings',
  playbackHelp:
    'Delays are in seconds. Warmup defaults to 10 seconds and allows 5–60 seconds. Other fields show their limits. Rest hours apply to constant-play leagues.',
  restStart: 'Rest starts (local)',
  restEnd: 'Rest ends (local)',
  restTimeline: (zone: string) => `Daily rest window · ${zone}`,
  restTimelineRange: (start: string, end: string, zone: string) =>
    `Rest hours from ${start} to ${end} · ${zone}`,
  restTimelineEmpty: 'No rest window configured.',
  restTimeHelpLabel: 'Help for local rest times',
  restTimeHelp:
    'The daily window is stored in UTC. Its local times may shift when daylight saving time changes.',
  leaguePlayback: 'League playback overrides',
  editLeaguePlayback: 'Edit overrides',
  restOverride: 'Override the world rest window',
  playbackLeague: 'League to configure',
  noPlaybackLeagues: 'Create a league to configure its playback.',
  discardPlayback: 'Discard edits',
  inheritedDelay: (seconds: number) => `Global: ${seconds}`,
  pacing: {
    warmupMs: 'Pregame warmup (s)',
    wrapupMs: 'Postgame wrap-up (s)',
    leaguePitchMs: 'League pitch delay (s)',
    roundPauseMs: 'Break between rounds (s)',
    exhibitionPitchMs: 'Exhibition pitch delay (s)',
  },
  forceSimulation: 'Force simulation',
  simulateRound: 'Simulate round now',
  catchUp: 'Catch up league',
  catchUpHelp:
    'Move a pending monthly season to this month and simulate games scheduled through now.',
  noCatchUp: 'No monthly leagues are available for catch-up.',
  caughtUp: (games: number) =>
    `Catch-up complete. ${games} ${games === 1 ? 'game' : 'games'} finalized.`,
  roundHelp:
    'Finish the selected round immediately, then resume normal pacing. Available for constant-play leagues.',
  roundOption: (name: string, round: number) => `${name} · Round ${round}`,
  roundLabel: 'League round',
  noRounds: 'No constant-play rounds are available.',
  simulated: (round: number, games: number) =>
    `Round ${round} finished. ${games} ${games === 1 ? 'game' : 'games'} finalized.`,
  maintenance: 'Season maintenance',
  maintenanceAction: 'Season maintenance operation',
  backupHelp: 'By default, maintenance saves a SQLite backup in the host’s backups directory.',
  skipBackup: 'Skip the backup for this reset',
  resetWithoutBackup: 'Current seasons reset. Backup skipped.',
  unavailable: 'Season maintenance requires a persistent world database.',
  playerTraits: 'Player traits',
  playerTraitAction: 'Player trait operation',
  regenerateTraits: 'Regenerate all traits',
  regenerateTraitsHelp:
    'Generate ratings for players whose traits are all neutral or missing. Players with existing non-neutral ratings keep their ratings.',
  regeneratedTraits: (count: number) =>
    `Regenerated traits for ${count} ${count === 1 ? 'player' : 'players'}.`,
  backfillPositions: 'Backfill secondary positions',
  backfillPositionsHelp:
    'Give some eligible players a secondary position using the same rules as player generation. Existing position training and saved edits are kept.',
  backfilledPositions: (count: number) =>
    `Added secondary positions for ${count} ${count === 1 ? 'player' : 'players'}.`,
  actions: {
    reset: {
      title: 'Reset current seasons',
      confirmation: 'RESET',
      description:
        'Restart all current published seasons with the latest engine, then replay to their saved progress. Clear and rebuild their games, stats, playoffs, and injured lists. Keep clubs, rosters, calendars, and archived seasons.',
    },
    reseed: {
      title: 'Reseed leagues',
      confirmation: 'RESEED',
      description:
        'Replace all leagues, club rosters, and game history with new Continental and Coastal seasons. Keep accounts, world customization, unsigned players, and global playback settings.',
    },
  },
  confirm: (word: string) => `Type ${word} to confirm`,
  cancel: 'Cancel',
  completed: (backup: string) => `Done. Backup saved as ${backup}.`,
} as const;
