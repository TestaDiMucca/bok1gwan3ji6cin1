const outfieldPositions: ReadonlySet<string> = new Set(['RF', 'LF', 'CF']);

export function displayPositions(positions: readonly (string | undefined)[]) {
  const unique = [
    ...new Set(positions.filter((position): position is string => Boolean(position))),
  ];
  if (![...outfieldPositions].every((position) => unique.includes(position))) return unique;

  const displayed: string[] = [];
  let outfieldAdded = false;
  for (const position of unique) {
    if (outfieldPositions.has(position)) {
      if (!outfieldAdded) displayed.push('OF');
      outfieldAdded = true;
    } else {
      displayed.push(position);
    }
  }
  return displayed;
}
