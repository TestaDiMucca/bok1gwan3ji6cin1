import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createPortraitPiece } = require('../../../scripts/new-portrait-piece.mjs') as {
  createPortraitPiece: (input: {
    rootDirectory: string;
    slot: string;
    name: string;
    pool?: string;
  }) => Promise<{ id: string; files: string[] }>;
};

it('copies flat hair layers and updates the selected pool labels', async () => {
  const rootDirectory = await mkdtemp(join(tmpdir(), 'portrait-piece-'));
  const hair = join(rootDirectory, 'assets/defaults/portraits/v1/f/hair');
  const labels = join(rootDirectory, 'src/web/copy/en/portrait-options-f.json');
  try {
    await mkdir(hair, { recursive: true });
    await mkdir(join(rootDirectory, 'src/web/copy/en'), { recursive: true });
    await writeFile(join(hair, '1.front.svg'), 'front');
    await writeFile(join(hair, '1.back.svg'), 'back');
    await writeFile(join(hair, '3.front.svg'), 'other');
    await writeFile(labels, JSON.stringify({ hair: { '1': 'First', '3': 'Third' } }));

    const result = await createPortraitPiece({
      rootDirectory,
      pool: 'f',
      slot: 'hair',
      name: 'New',
    });
    expect(result.id).toBe('4');
    expect(result.files.sort()).toEqual([join(hair, '4.back.svg'), join(hair, '4.front.svg')]);
    expect(await readFile(join(hair, '4.front.svg'), 'utf8')).toBe('front');
    expect(await readFile(join(hair, '4.back.svg'), 'utf8')).toBe('back');
    expect(JSON.parse(await readFile(labels, 'utf8')).hair['4']).toBe('New');
    await expect(
      createPortraitPiece({ rootDirectory, pool: 'f', slot: 'hair', name: 'new' }),
    ).rejects.toThrow('already has');
  } finally {
    await rm(rootDirectory, { recursive: true, force: true });
  }
});
