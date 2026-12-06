import { stdout } from 'node:process';
import { styleText } from 'node:util';
import terminalLink from 'terminal-link';

const url = 'http://127.0.0.1:5173/exhibition';
const heading = styleText(['bold', 'cyan'], '  THE BASEBALL  /  DEVELOPMENT');
const link = terminalLink(styleText(['bold', 'underline'], url), url, { fallback: (text) => text });
stdout.write(`\n${heading}\n  Exhibition  ${link}\n  ${styleText('dim', 'Start in the browser. Restart dev to reset the game.')}\n\n`);
