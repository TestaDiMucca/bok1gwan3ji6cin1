import type { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { defaultLeagueSeed } from '#data/generation/league-defaults';
import {
  leaguePresets,
  schedulingModes,
  type LeaguePreset,
  type SchedulingMode,
} from '#models/league/league';
import {
  initializeInterleague,
  initializeLeague,
  initializeStandaloneLeagues,
} from '#server/league/repository';
import type { LeagueSeedOptions } from './league.ts';

const setupArguments = {
  short: { type: 'boolean' },
  seed: { type: 'string' },
  league: { type: 'string' },
  mode: { type: 'string' },
  'opening-date': { type: 'string' },
  month: { type: 'string' },
  'time-zone': { type: 'string' },
  interleague: { type: 'boolean' },
} as const;

interface SetupOptions {
  readonly calendar: LeagueSeedOptions;
  readonly interleague: boolean;
  readonly yes: boolean;
}

export function readSetupOptions(args: string[], reseed = false): SetupOptions {
  const { values } = parseArgs({
    args,
    options: reseed ? { ...setupArguments, yes: { type: 'boolean' } as const } : setupArguments,
  });
  const seed = chooseSeed(values.seed);
  const league = values.league as LeaguePreset | undefined;
  if (league !== undefined && !leaguePresets.includes(league))
    throw new Error('Choose continental or coastal for --league.');
  const { mode, openingDate } = calendarOptions(values.mode, values.month, values['opening-date']);
  if (values.interleague && (values.league || values.short))
    throw new Error('--interleague provisions both full leagues together.');
  return {
    calendar: {
      seed,
      league,
      preset: values.short ? 'short' : 'full',
      mode,
      openingDate,
      calendarTimeZone: values['time-zone'],
    },
    interleague: values.interleague === true,
    yes: 'yes' in values && values.yes === true,
  };
}

function chooseSeed(input?: string): number {
  const seed = input === undefined ? defaultLeagueSeed : Number(input);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || input?.trim() === '') {
    throw new Error('The league seed must be an integer between 0 and 4294967295.');
  }
  return seed;
}

function calendarOptions(
  input: string | undefined,
  month: string | undefined,
  start: string | undefined,
) {
  const mode = (input ?? 'constant') as SchedulingMode;
  if (!schedulingModes.includes(mode))
    throw new Error('Choose constant, real-time or monthly for --mode.');
  if (
    (month !== undefined && mode !== 'monthly') ||
    (start !== undefined && mode !== 'real-time')
  ) {
    throw new Error(
      'Use --month YYYY-MM with monthly play, or --opening-date YYYY-MM-DD with real-time play.',
    );
  }
  return { mode, openingDate: month ?? start };
}

export function setUpLeagues(
  database: DatabaseSync,
  { calendar, interleague }: SetupOptions,
): string[] {
  if (interleague) {
    const { created, leagues } = initializeInterleague(database, calendar);
    return [`${created ? 'Created' : 'Opened'} interleague pair (${leagues.join(' and ')})`];
  }
  const seasons = calendar.league
    ? [initializeLeague(database, calendar)]
    : initializeStandaloneLeagues(database, calendar);
  return seasons.map(
    ({ created, name, preset, seed, gamesPerClub }) =>
      `${created ? 'Created' : 'Opened'} ${name} (${preset} season, seed ${seed}, ${gamesPerClub} games per club)`,
  );
}
