// Copies the Stockfish WASM engine (and its GPL license) from node_modules into public/,
// so Vite serves it as a static file the Web Worker can load. Runs before dev and build.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('stockfish/package.json'));
const out = join(dirname(new URL(import.meta.url).pathname), '..', 'public', 'stockfish');
mkdirSync(out, { recursive: true });

for (const file of ['bin/stockfish-19-lite-single.js', 'bin/stockfish-19-lite-single.wasm', 'Copying.txt']) {
  copyFileSync(join(pkgDir, file), join(out, file.split('/').pop()));
}
console.log('Copied Stockfish engine to public/stockfish');
