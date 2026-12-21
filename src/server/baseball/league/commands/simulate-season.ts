import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { argv, stderr, stdout } from 'node:process';
import { parseArgs } from 'node:util';
import { leagueDataDirectory, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { configuredLeagueDuration } from '#server/baseball/league/running/pacing-options';
import { fastForwardLeague, type SimulationLimit } from '#server/baseball/league/running/slate-runner';

const invokedAt = Date.now();
try {
  const { leagueId, limit } = readOptions(argv.slice(2));
  using runner = acquireWorldLease(leagueDataDirectory());
  using publication = acquireWorldLease(runner.directory, 'publication');
  const filename = join(publication.directory, 'world.sqlite');
  if (!existsSync(filename))
    throw new Error(`No world database in ${publication.directory}. Run setup:league first.`);
  using database = openLeagueDatabase(publication.directory);
  const abort = new AbortController();
  function stop(code: number) {
    process.exitCode = code;
    abort.abort();
  }
  process.once('SIGINT', () => stop(130));
  process.once('SIGTERM', () => stop(143));
  const games = await fastForwardLeague(database, filename, {
    leagueId,
    limit,
    signal: abort.signal,
    slatePauseMs: configuredLeagueDuration('LEAGUE_SLATE_PAUSE_MS'),
  });
  if (limit.kind === 'through-now')
    stdout.write(`Calendar cutoff ${new Date(limit.instant).toISOString()}\n`);
  const outcome = abort.signal.aborted ? 'Stopped at the saved checkpoint. Finalized' : 'Finalized';
  stdout.write(`${outcome} ${games} new ${games === 1 ? 'game' : 'games'}.\n`);
} catch (error) {
  stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

function readOptions(args: string[]): { leagueId: string; limit: SimulationLimit } {
  const { values } = parseArgs({
    args,
    options: {
      league: { type: 'string' },
      'through-slate': { type: 'string' },
      'through-now': { type: 'boolean' },
      'complete-season': { type: 'boolean' },
    },
  });
  if (!values.league?.trim()) throw new Error('Choose a league with --league <id>.');
  const slate = values['through-slate'];
  const limits = [slate !== undefined, values['through-now'], values['complete-season']].filter(
    Boolean,
  );
  if (limits.length !== 1)
    throw new Error('Choose one of --through-slate N, --complete-season, or --through-now.');
  if (slate !== undefined && !/^\d+$/.test(slate))
    throw new Error('--through-slate requires a regular-season slate number.');
  const limit: SimulationLimit =
    slate !== undefined
      ? { kind: 'through-slate', slate: Number(slate) }
      : values['complete-season']
        ? { kind: 'complete-season' }
        : { kind: 'through-now', instant: invokedAt };
  return { leagueId: values.league, limit };
}
