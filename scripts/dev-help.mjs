import { stdout } from 'node:process';
import { styleText } from 'node:util';
import terminalLink from 'terminal-link';

const baseUrl = 'http://127.0.0.1:5173';
const heading = styleText(['bold', 'cyan'], '  THE BASEBALL  /  DEVELOPMENT');
const link = (url) =>
  terminalLink(styleText(['bold', 'underline'], url), url, { fallback: (text) => text });
stdout.write(
  `\n${heading}\n  Leagues     ${link(`${baseUrl}/leagues`)}\n  Exhibition  ${link(`${baseUrl}/exhibition`)}\n  ${styleText('dim', 'Set up both leagues with npm run setup:league. Restart dev to reset the exhibition.')}\n\n`,
);
