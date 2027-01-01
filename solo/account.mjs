// Optional "Sign in with Nexlink" and one saved profile per person, under /chess/api/.
// Nexlink only tells us a name and an identifier made for this app (see its docs/api/app-sign-in.md).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { mergeProfiles, restoreProfile } from './profile.js';

const DAY = 86400, SESSION = 90 * DAY, ATTEMPT = 600, MAX_BODY = 400_000;
const token = () => randomBytes(32).toString('base64url'), digest = value => createHash('sha256').update(value).digest('base64url');
const KEY = /^chess\/(sessions|profiles)\/[A-Za-z0-9_-]{43}$/;

/** Keys are `chess/sessions/…` and `chess/profiles/…`; get() gives null when absent. */
export const fileStore = directory => {
  const path = key => { if (!KEY.test(key)) throw Error('badKey'); return resolve(directory, key + '.json'); };
  return {
    async get(key) { try { return JSON.parse(await readFile(path(key), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } },
    async put(key, value) { const file = path(key); await mkdir(dirname(file), { recursive: true }); await writeFile(file + '.tmp', JSON.stringify(value), { mode: 0o600 }); await rename(file + '.tmp', file); },
    async delete(key) { await rm(path(key), { force: true }); },
  };
};

export function accounts({ clientId, origin, store, web = 'https://nexlink.ph', api = 'https://api.nexlink.ph/api', fetch = globalThis.fetch, clock = Date.now } = {}) {
  const enabled = Boolean(clientId && origin && store), secure = origin?.startsWith('https:'), prefix = secure ? '__Host-' : '';
  const redirect = `${origin}/chess/api/return`, queue = new Map();
  const cookie = (name, value, age) => `${prefix}${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const read = (request, name) => (request.headers.cookie || '').split(/; */).find(part => part.startsWith(`${prefix}${name}=`))?.slice(prefix.length + name.length + 1) || '';
  const json = (response, status, value, headers = {}) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); response.end(JSON.stringify(value)); return true; };
  const redirectTo = (response, location, cookies) => { response.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': cookies }); response.end(); return true; };
  const sessionKey = value => `chess/sessions/${digest(value)}`, profileKey = sub => `chess/profiles/${digest(sub)}`;
  async function session(request) {
    const value = read(request, 'chess_session'); if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
    const found = await store.get(sessionKey(value)); if (!found) return null;
    const saved = await store.get(profileKey(found.sub));
    // Erasing also ends the sessions of other devices, or they would send the data back.
    if (found.expires > clock() && !(saved?.erased >= found.created)) return { ...found, key: sessionKey(value), saved: saved?.erased ? null : saved };
    await store.delete(sessionKey(value)); return null;
  }
  async function body(request) {
    const chunks = []; let size = 0;
    for await (const chunk of request) { size += chunk.length; if (size <= MAX_BODY) chunks.push(chunk); else if (size > 10 * MAX_BODY) break; } // read a little more, so that the refusal can be delivered
    if (size > MAX_BODY) throw Object.assign(Error('tooLarge'), { status: 413 });
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  /** One write at a time per person, so two devices cannot overwrite each other. */
  function exclusive(key, work) {
    const run = (queue.get(key) || Promise.resolve()).catch(() => {}).then(work); queue.set(key, run);
    return run.finally(() => { if (queue.get(key) === run) queue.delete(key); });
  }
  async function finish(url, request, response) {
    const [state, verifier] = read(request, 'chess_login').split('.'), given = url.searchParams.get('state') || '', code = url.searchParams.get('code'), clear = cookie('chess_login', '', 0);
    const fail = reason => redirectTo(response, `/chess/#signin=${reason}`, [clear]);
    if (!state || !verifier || given.length !== state.length || !timingSafeEqual(Buffer.from(digest(given)), Buffer.from(digest(state)))) return fail('failed');
    if (!code) return fail(url.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed');
    try {
      const answer = await fetch(`${api}/auth/apps/identity`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000), body: JSON.stringify({ client_id: clientId, redirect_uri: redirect, code, code_verifier: verifier }) });
      const person = answer.ok ? await answer.json() : null;
      if (typeof person?.sub !== 'string' || !person.sub) return fail('failed');
      const value = token();
      await store.put(sessionKey(value), { sub: person.sub, name: String(person.name ?? '').slice(0, 30), created: clock(), expires: clock() + SESSION * 1000 });
      return redirectTo(response, '/chess/#signin=done', [clear, cookie('chess_session', value, SESSION)]);
    } catch (error) { console.error('Chess sign-in', error.name); return fail('failed'); }
  }
  async function route(request, response, url) {
    const action = `${request.method} ${url.pathname.slice('/chess/api/'.length)}`;
    if (!enabled) return json(response, action === 'GET account' ? 200 : 404, { available: false });
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== origin) return json(response, 403, { error: 'origin' });
    if (action === 'GET login') {
      const state = token(), verifier = token();
      const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', state, code_challenge: digest(verifier), code_challenge_method: 'S256' });
      return redirectTo(response, `${web}/auth/app?${query}`, [cookie('chess_login', `${state}.${verifier}`, ATTEMPT)]);
    }
    if (action === 'GET return') return finish(url, request, response);
    const person = await session(request);
    // `id` only lets the page notice that another person signed in on this device.
    if (action === 'GET account') return json(response, 200, { available: true, ...(person && { id: digest(person.sub).slice(0, 16), name: person.name }) });
    if (!person) return json(response, 401, { error: 'signedOut' });
    const key = profileKey(person.sub);
    if (action === 'GET profile') return json(response, 200, { profile: person.saved });
    if (action === 'PUT profile') {
      let sent; try { sent = restoreProfile(await body(request)); } catch (error) { return json(response, error.status || 400, { error: 'badProfile' }); }
      const merged = await exclusive(key, async () => { const saved = await store.get(key); if (saved?.erased >= person.created) return null; const merged = saved && !saved.erased ? mergeProfiles(restoreProfile(saved), sent) : sent; await store.put(key, merged); return merged; });
      return merged ? json(response, 200, { profile: merged }) : json(response, 401, { error: 'signedOut' });
    }
    if (action === 'POST logout' || action === 'DELETE profile') {
      if (action === 'DELETE profile') await exclusive(key, () => store.put(key, { erased: clock() }));
      await store.delete(person.key); return json(response, 200, {}, { 'Set-Cookie': cookie('chess_session', '', 0) });
    }
    return json(response, 404, { error: 'notFound' });
  }
  return async (request, response) => {
    const url = new URL(request.url, 'http://host'); if (!url.pathname.startsWith('/chess/api/')) return false;
    try { return await route(request, response, url); }
    catch (error) { console.error('Chess account', error.message); return response.headersSent ? true : json(response, 503, { error: 'unavailable' }); }
  };
}
