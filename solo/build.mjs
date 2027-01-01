// Builds the static training site into site/. Any web host can serve it.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
const site = new URL('../site/', import.meta.url), here = new URL('./', import.meta.url), 
  fish = pathToFileURL(dirname(createRequire(import.meta.url).resolve('stockfish/package.json')) + '/');
await rm(site, { recursive: true, force: true }); await mkdir(new URL('engine/', site), { recursive: true });
await build({
  entryPoints: [new URL('app.js', here).pathname], outfile: new URL('app.js', site).pathname, bundle: true, format: 'esm', target: 'es2022', minify: true,
  plugins: [{ name: 'browser-random', setup(builder) {
    builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: 'random', namespace: 'browser' }));
    builder.onLoad({ filter: /.*/, namespace: 'browser' }, () => ({ contents: 'export const randomInt=max=>Math.floor(Math.random()*max);' }));
  } }],
});
for (const file of ['index.html', 'style.css']) await cp(new URL(file, here), new URL(file, site));
await cp(new URL('data/puzzles.json', here), new URL('puzzles.json', site));
for (const file of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']) await cp(new URL('bin/' + file, fish), new URL('engine/' + file, site));
await cp(new URL('Copying.txt', fish), new URL('engine/Copying.txt', site));
console.log('Built site/');
