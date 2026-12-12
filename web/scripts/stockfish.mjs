import { copyFile, mkdir, readFile } from 'node:fs/promises';

const source = new URL('../node_modules/stockfish/', import.meta.url);
const output = new URL('../public/engine/', import.meta.url);
const pkg = JSON.parse(await readFile(new URL('package.json', source), 'utf8'));
if (pkg.version !== '17.1.0') throw Error('Recheck the engine filenames and corresponding source before upgrading Stockfish');
await mkdir(output, { recursive: true });
const binary = 'stockfish-17.1-lite-single-03e3232';
await Promise.all([
  ['src/' + binary + '.js', binary + '.js'],
  ['src/' + binary + '.wasm', binary + '.wasm'],
  ['Copying.txt', 'COPYING.txt'],
  ['AUTHORS', 'AUTHORS.txt'],
].map(([from, to]) => copyFile(new URL(from, source), new URL(to, output))));
