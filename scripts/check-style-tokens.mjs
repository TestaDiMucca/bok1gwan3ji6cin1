import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import process from 'node:process';

// SVG geometry and border widths use local units. Spacing and colors use shared tokens.
export function styleTokenFindings(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const findings = [];
  for (const [index, line] of source.split('\n').entries()) {
    if (/(?:#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\()/i.test(line))
      findings.push(`Line ${index + 1}: use a color token.`);
    for (const match of line.matchAll(
      /\b(?:gap|(?:margin|padding)(?:-[\w-]+)?)\s*:\s*([^;{}]+)/g,
    )) {
      const value = match[1]
        .replace(/var\(--space-[\w-]+\)/g, '')
        .replace(/\b(?:0|auto)\b/g, '')
        .trim();
      if (value) findings.push(`Line ${index + 1}: use a spacing token.`);
    }
  }
  return findings;
}

if (process.argv[2] === '--self-test') {
  assert.equal(styleTokenFindings('color: #fff;').length, 1);
  assert.equal(styleTokenFindings('gap: 13px;').length, 1);
  assert.equal(styleTokenFindings('gap: var(--space-sm);').length, 0);
} else {
  const files = process.argv.slice(2);
  if (!files.length) {
    process.stderr.write('Provide CSS file paths or --self-test.\n');
    process.exitCode = 2;
  }
  for (const file of files) {
    const findings = styleTokenFindings(readFileSync(file, 'utf8'));
    if (findings.length) {
      process.stderr.write(`${file}\n${findings.join('\n')}\n`);
      process.exitCode = 1;
    }
  }
}
