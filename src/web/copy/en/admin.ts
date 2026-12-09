export const adminCopy = {
  clubColors: 'Club colors',
  regenerateClubColors: 'Regenerate club colors',
  confirmClubColors: 'Replace the current colors of every club?',
  updatedClubColors: (count: number) => `Regenerated colors for ${count} clubs.`,
  playback: 'Playback settings',
  playbackHelp:
    'Delays are in seconds, with a 1-second minimum. An existing round break ends at its scheduled time.',
  leaguePlayback: 'League playback overrides',
  leaguePlaybackHelp:
    'Leave a field blank to use the global setting. Pitch delays apply when a game opens and use the home league for shared games. Round breaks apply to constant play. Paired leagues wait for both breaks.',
  playbackLeague: 'League to configure',
  noPlaybackLeagues: 'Create a league to configure its playback.',
  discardPlayback: 'Discard edits',
  inheritedDelay: (seconds: number) => `Global: ${seconds}`,
  pacing: {
    leaguePitchMs: 'League pitch delay (s)',
    roundPauseMs: 'Break between rounds (s)',
    exhibitionPitchMs: 'Exhibition pitch delay (s)',
  },
  simulateRound: 'Simulate round now',
  roundHelp:
    'Finish the selected round immediately, then resume normal pacing. Available for constant-play leagues.',
  roundOption: (name: string, round: number) => `${name} · Round ${round}`,
  roundLabel: 'League round',
  noRounds: 'No constant-play rounds are available.',
  simulated: (round: number, games: number) =>
    `Round ${round} finished. ${games} ${games === 1 ? 'game' : 'games'} finalized.`,
  maintenance: 'Season maintenance',
  backupHelp: 'By default, maintenance saves a SQLite backup in the host’s backups directory.',
  skipBackup: 'Skip the backup for this reset',
  resetWithoutBackup: 'Current seasons reset. Backup skipped.',
  unavailable: 'Season maintenance requires a persistent world database.',
  playerTraits: 'Player traits',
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
        'Restart all current published seasons with the latest engine. Clear their games, stats, playoffs, and injured lists. Keep clubs, rosters, calendars, and archived seasons.',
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
