import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import console from 'node:console';
import { copyFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import process, { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { promisify } from 'node:util';
import { URL, fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));

const categoryFolders = {
  face: 'faces',
  eyes: 'eyes',
  nose: 'noses',
  mouth: 'mouths',
  hair: 'hair',
  facialHair: 'facial-hair',
  accessory: 'accessories',
  cap: 'caps',
  jersey: 'jerseys',
};

const runFile = promisify(execFile);

function optionsPath(root, pool) {
  const suffix = pool === 'm' ? '' : `-${pool}`;
  return join(root, `src/web/copy/en/portrait-options${suffix}.json`);
}

function piecePool(pool, slot) {
  return slot === 'cap' || slot === 'jersey' ? 'shared' : pool;
}

export async function createPortraitPiece({ rootDirectory, slot, name, pool = 'm' }) {
  if (pool !== 'm' && pool !== 'f') throw new Error('Choose M or F.');
  const folder = categoryFolders[slot];
  if (!folder) throw new Error(`Unknown portrait piece category: ${slot}`);
  const label = name.trim();
  if (!label) throw new Error('Enter a name for the portrait picker.');

  const destinationPool = piecePool(pool, slot);
  const labelsFile = optionsPath(rootDirectory, destinationPool);
  const labels = JSON.parse(await readFile(labelsFile, 'utf8'));
  const categoryLabels = labels[slot];
  if (!categoryLabels) throw new Error(`No picker labels exist for ${slot}.`);
  if (
    Object.values(categoryLabels).some(
      (existing) => existing.toLocaleLowerCase('en') === label.toLocaleLowerCase('en'),
    )
  )
    throw new Error(`The picker already has a ${label} option for ${slot}.`);

  const categoryDirectory = join(
    rootDirectory,
    'assets/defaults/portraits/v1',
    destinationPool,
    folder,
  );
  const files = (await readdir(categoryDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /^\d+(?:\.(?:front|back))?\.svg$/.test(entry.name))
    .map(({ name }) => name);
  const variants = [...new Set(files.map((file) => Number.parseInt(file, 10)))].sort(
    (left, right) => left - right,
  );
  if (!variants.length) throw new Error(`No template portrait pieces exist in ${folder}.`);

  const templateFiles = files.filter((file) => Number.parseInt(file, 10) === variants[0]);
  const labelIds = Object.keys(categoryLabels)
    .filter((key) => /^\d+$/.test(key))
    .map(Number);
  const id = String(Math.max(variants.at(-1), ...labelIds) + 1);
  const destinations = templateFiles.map((file) =>
    join(categoryDirectory, file.replace(/^\d+/, id)),
  );
  const temporaryOptionsPath = `${labelsFile}.${process.pid}.tmp`;
  const createdFiles = [];
  let createdTemporaryOptions = false;
  try {
    for (const [index, filename] of templateFiles.entries()) {
      await copyFile(
        join(categoryDirectory, filename),
        destinations[index],
        constants.COPYFILE_EXCL,
      );
      createdFiles.push(destinations[index]);
    }

    const updatedLabels = {
      ...labels,
      [slot]: { ...categoryLabels, [id]: label },
    };
    await writeFile(temporaryOptionsPath, `${JSON.stringify(updatedLabels, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    createdTemporaryOptions = true;
    await rename(temporaryOptionsPath, labelsFile);
    createdTemporaryOptions = false;
  } catch (error) {
    if (createdTemporaryOptions) await rm(temporaryOptionsPath, { force: true });
    for (const file of createdFiles) await rm(file, { force: true });
    throw error;
  }

  return {
    id,
    files: destinations,
    optionsPath: labelsFile,
  };
}

async function main() {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const pool = (await prompt.question('Portrait pool [M/F]: ')).trim().toLowerCase();
    if (pool !== 'm' && pool !== 'f') throw new Error('Choose M or F.');
    const labels = JSON.parse(await readFile(optionsPath(rootDirectory, pool), 'utf8'));
    const sharedLabels = JSON.parse(await readFile(optionsPath(rootDirectory, 'shared'), 'utf8'));
    const availableLabels = { ...labels, ...sharedLabels };
    const categories = Object.entries(categoryFolders).filter(([slot]) =>
      Object.hasOwn(availableLabels, slot),
    );
    if (categories.length !== Object.keys(availableLabels).length)
      throw new Error('Portrait picker categories and template folders do not match.');

    console.log('Choose a portrait piece:');
    categories.forEach(([slot], index) => {
      const label = slot.replace(/([A-Z])/g, ' $1');
      console.log(`  ${index + 1}. ${label[0].toUpperCase()}${label.slice(1)}`);
    });
    const selection = await prompt.question(`Category [1-${categories.length}]: `);
    const index = Number(selection.trim()) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= categories.length)
      throw new Error('Choose a category number from the list.');

    const [slot] = categories[index];
    const categoryLabels = availableLabels[slot];
    let name = '';
    while (!name) {
      name = (await prompt.question('Name to show in the picker: ')).trim();
      if (!name) console.log('Enter a non-empty picker name.');
      else if (
        Object.values(categoryLabels).some(
          (existing) => existing.toLocaleLowerCase('en') === name.toLocaleLowerCase('en'),
        )
      ) {
        console.log('That name is already used in this category.');
        name = '';
      }
    }

    const created = await createPortraitPiece({ rootDirectory, slot, name, pool });
    console.log(`Created ${slot} variant ${created.id}: ${name}`);
    console.log('Generated files:');
    for (const path of created.files) console.log(`  ${path}`);
    console.log(`Picker labels: ${created.optionsPath}`);

    if (process.platform === 'darwin') {
      try {
        await runFile('open', ['-R', created.files[0]]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`Could not open the folder in Finder: ${message}`);
      }
    }
  } finally {
    prompt.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Could not create portrait piece: ${message}`);
    process.exitCode = 1;
  });
}
