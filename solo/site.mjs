// Serves the built site under /chess/ on a Retro Museum room host (its `requestHandler`).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8' };
const FILES = ['index.html', 'app.js', 'style.css', 'puzzles.json', 'engine/stockfish-19-lite-single.js', 'engine/stockfish-19-lite-single.wasm', 'engine/Copying.txt'];
/** Reads every file once; throws if the site was not built. */
export async function trainingSite(directory = fileURLToPath(new URL('../site/', import.meta.url))) {
  const files = new Map(await Promise.all(FILES.map(async name => [name, await readFile(`${directory}/${name}`)])));
  return async (request, response) => {
    const path = new URL(request.url, 'http://host').pathname;
    if (request.method !== 'GET' && request.method !== 'HEAD') return false;
    if (path === '/chess') { response.writeHead(308, { Location: '/chess/' }).end(); return true; }
    if (!path.startsWith('/chess/')) return false;
    const name = path.slice(7) || 'index.html', body = files.get(name);
    if (!body) return false;
    response.writeHead(200, { 'Content-Type': TYPES[name.split('.').pop()], 'Content-Length': body.length, 'Cache-Control': name.startsWith('engine/') ? 'public, max-age=86400' : 'no-cache' });
    response.end(request.method === 'HEAD' ? undefined : body); return true;
  };
}
