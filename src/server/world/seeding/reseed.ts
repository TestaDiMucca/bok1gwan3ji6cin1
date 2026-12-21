import { argv, stdin, stderr, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { leagueDataDirectory } from '#server/infrastructure/storage/database';
import { reseedWorld } from './reseed-world.ts';
import { readSetupOptions } from './setup-options.ts';

try {
  const options = readSetupOptions(argv.slice(2), true);
  const directory = leagueDataDirectory();
  if (options.yes || (await confirm(directory))) {
    const world = await reseedWorld(directory, options);
    if (world.backup) stdout.write(`Backup saved to ${world.backup}\n`);
    stdout.write([...world.messages, world.directory].join('\n') + '\n');
  } else {
    stdout.write('Reseed cancelled.\n');
  }
} catch (error) {
  stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

async function confirm(directory: string): Promise<boolean> {
  if (!stdin.isTTY)
    throw new Error('Use --yes to confirm a reseed without an interactive terminal.');
  const terminal = createInterface({ input: stdin, output: stdout });
  try {
    return (
      (
        await terminal.question(
          `Back up and rebuild the world in ${directory}? Type yes to continue. `,
        )
      )
        .trim()
        .toLowerCase() === 'yes'
    );
  } finally {
    terminal.close();
  }
}
