import { argv, stdout } from 'node:process';
import { leagueDataDirectory, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { readSetupOptions, setUpLeagues } from './setup-options.ts';

const options = readSetupOptions(argv.slice(2));
using lease = acquireWorldLease(leagueDataDirectory(), 'publication');
using database = openLeagueDatabase(lease.directory);
const messages = setUpLeagues(database, options);
stdout.write([...messages, lease.directory].join('\n') + '\n');
