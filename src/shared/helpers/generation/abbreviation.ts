const vowels = /[AEIOU]/;

function skeleton(word: string) {
  const letters = [...word.toUpperCase().replace(/[^A-Z]/g, '')];
  return letters.filter((letter, index) => index === 0 || !vowels.test(letter)).join('');
}

function collapse(text: string) {
  return text.replace(/(.)\1+/g, '$1');
}

function subsequences(source: string, length: number) {
  const results: string[] = [];
  const rest = [...source.slice(1)];
  const pick = (start: number, chosen: string) => {
    if (chosen.length === length) return void results.push(chosen);
    for (let index = start; index < rest.length && results.length < 24; index++)
      pick(index + 1, chosen + rest[index]);
  };
  pick(0, source[0]);
  return results;
}

/** Ordered 3–4 letter abbreviation candidates for a club name, best first. */
export function abbreviationCandidates(name: string): string[] {
  const words = name.split(/[^A-Za-z]+/).filter(Boolean);
  const sources = [
    words.length >= 3 ? words.map((word) => word[0].toUpperCase()).join('') : '',
    collapse(words.map(skeleton).join('')),
    collapse(words.slice(0, 2).map(skeleton).join('')),
    words.join('').toUpperCase(),
  ].filter((source) => source.length >= 3);
  const candidates = new Set<string>();
  for (const length of [3, 4])
    for (const source of sources) {
      if (source.length < length) continue;
      candidates.add(source.slice(0, length));
      for (const variant of subsequences(source, length)) candidates.add(variant);
    }
  return [...candidates];
}

/** First unused generated abbreviation, or the fallback when none can be generated. */
export function pickAbbreviation(
  name: string,
  isTaken: (abbreviation: string) => boolean,
  fallback: string,
) {
  return abbreviationCandidates(name).find((candidate) => !isTaken(candidate)) ?? fallback;
}
