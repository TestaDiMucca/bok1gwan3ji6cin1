import { compareCohesion } from './balance.ts';

const seeds = process.argv.slice(2).map(Number);
if (seeds.some((seed) => !Number.isSafeInteger(seed) || seed < 0))
  throw new Error('Provide nonnegative integer seeds.');
console.log(JSON.stringify(await compareCohesion(seeds.length ? seeds : [2025]), null, 2));
