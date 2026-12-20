import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';

const wanted = readFileSync(
  new URL('../.nvmrc', import.meta.url),
  'utf8',
).trim();
const actual = process.versions.node;

if (actual.split('.')[0] !== wanted.split('.')[0]) {
  process.stderr.write(
    `Node ${wanted} is required (see .nvmrc) but this is ${actual}.\n` +
      'Run: . ~/.nvm/nvm.sh && nvm use\n',
  );
  process.exit(1);
}
