import {
  saveUploadSettings,
  stageArtwork,
  uploadSettings,
} from '#server/management/artwork/artwork';
import { readSeasonClubBranding } from '#server/league/history/season-branding';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { readSeason } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { acquireWorldLease } from '#server/storage/world/world-lease';
import { reseedWorld } from './reseed-world.ts';
import { readSetupOptions } from './setup-options.ts';

it('preserves a backup and unrelated files when rebuilding a world with new setup options', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reseed-'));
  const initial = readSetupOptions(
    ['--short', '--league', 'continental', '--seed', '81', '--yes'],
    true,
  );
  const note = join(directory, 'keep.txt');
  try {
    writeFileSync(note, 'keep this');
    expect((await reseedWorld(directory, initial)).backup).toBeUndefined();
    await expect(
      reseedWorld(directory, { ...initial, calendar: { ...initial.calendar, mode: 'real-time' } }),
    ).rejects.toThrow(/opening date/);
    {
      using original = openLeagueDatabase(directory);
      expect(readSeason(original)?.seed).toBe(81);
    }

    const changed = readSetupOptions(
      [
        '--short',
        '--league',
        'coastal',
        '--seed',
        '92',
        '--mode',
        'monthly',
        '--month',
        '2025-02',
        '--time-zone',
        'America/Los_Angeles',
        '--yes',
      ],
      true,
    );
    const result = await reseedWorld(directory, changed);
    expect(result.backup).toContain('/backups/world-');
    expect(readFileSync(note, 'utf8')).toBe('keep this');
    using archived = new DatabaseSync(result.backup!, { readOnly: true });
    using world = openLeagueDatabase(directory);
    expect(readSeason(archived)?.seed).toBe(81);
    expect(readSeason(world, 'coastal')).toMatchObject({
      seed: 92,
      mode: 'monthly',
      openingDate: '2025-02',
    });
    expect(readSeason(world)).toBeUndefined();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('refuses to rebuild a world owned by a server and serializes setup separately', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-lease-'));
  const options = readSetupOptions(['--short', '--yes'], true);
  try {
    {
      using server = acquireWorldLease(directory);
      using setup = acquireWorldLease(server.directory, 'publication');
      expect(() => acquireWorldLease(setup.directory, 'publication')).toThrow(/busy/);
      await expect(reseedWorld(directory, options)).rejects.toThrow(/Stop its server/);
    }
    expect((await reseedWorld(directory, options)).messages).toHaveLength(2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('preserves uploaded art and freezes restored draft branding into reseeded seasons', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-reseed-branding-'));
  const options = readSetupOptions(
    ['--short', '--league', 'continental', '--seed', '81', '--yes'],
    true,
  );
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  try {
    await reseedWorld(directory, options);
    let logo: string;
    {
      using db = openLeagueDatabase(directory);
      logo = stageArtwork(db, { kind: 'logo', svg }).id;
      db.prepare("UPDATE teams SET logo_id=?,primary_color='#235678' WHERE id='north-1'").run(logo);
      db.prepare("UPDATE leagues SET logo_id=?,accent='coast' WHERE id='continental'").run(logo);
      db.prepare(
        "UPDATE roster_players SET player=json_set(player,'$.portrait.recipe.face','6') WHERE id=?",
      ).run('north-1-b1');
      saveUploadSettings(db, { quotaBytes: 7_000_000, cleanupEnabled: true });
    }
    await reseedWorld(directory, options);
    using world = openLeagueDatabase(directory);
    expect(readSeason(world)).toMatchObject({ logoId: logo, accent: 'coast' });
    expect(readSeasonClubBranding(world, 'continental-1', 'north-1')).toMatchObject({
      logoId: logo,
      primaryColor: '#235678',
    });
    expect(uploadSettings(world)).toMatchObject({ quotaBytes: 7_000_000, cleanupEnabled: true });
    expect(
      world
        .prepare(
          "SELECT player ->> '$.portrait.recipe.face' AS face FROM roster_players WHERE id='north-1-b1'",
        )
        .get()?.face,
    ).toBe('6');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
