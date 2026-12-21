import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { argv } from 'node:process';
import { leagueDataDirectory, openLeagueDatabase } from '#server/infrastructure/storage/database';
import { acquireWorldLease } from '#server/infrastructure/storage/world/world-lease';
import { placeOnInjuredList } from '#server/baseball/league/workload/injured-list';

const [player, games, ...extra] = argv.slice(2);
if (!player || !games || extra.length)
  throw new Error('Usage: npm run dev:injury -- <player-id> <games-missed>');
using runner = acquireWorldLease(leagueDataDirectory());
using publication = acquireWorldLease(runner.directory, 'publication');
if (!existsSync(join(publication.directory, 'world.sqlite')))
  throw new Error('Run setup:league before placing a player on the Injured List.');
using database = openLeagueDatabase(publication.directory);
placeOnInjuredList(database, player, Number(games));
console.log(`${player} placed on the Injured List for ${games} club games.`);
