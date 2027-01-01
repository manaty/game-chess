import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import '../solo/build.mjs';
import * as P from '../solo/profile.js';
import { accounts, fileStore } from '../solo/account.mjs';

// Stands in for Nexlink, with the contract of its docs/api/app-sign-in.md.
let nexlink, host, browser, url, directory, person = 'ana', consent = true, now = Date.now();
const codes = new Map(), listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const handler = async (request, response) => {
  const at = new URL(request.url, 'http://n');
  if (at.pathname === '/auth/app') {
    const back = new URL(at.searchParams.get('redirect_uri')); back.searchParams.set('state', at.searchParams.get('state'));
    assert.equal(at.searchParams.get('code_challenge_method'), 'S256');
    if (consent) { const code = `code${codes.size}`; codes.set(code, { person, challenge: at.searchParams.get('code_challenge'), redirect: at.searchParams.get('redirect_uri') }); back.searchParams.set('code', code); } else back.searchParams.set('error', 'access_denied');
    return response.writeHead(302, { Location: back.href }).end();
  }
  let text = ''; for await (const chunk of request) text += chunk;
  const sent = JSON.parse(text), grant = codes.get(sent.code); codes.set(sent.code, null);
  const good = grant && sent.client_id === 'chess-client' && sent.redirect_uri === grant.redirect && createHash('sha256').update(sent.code_verifier).digest('base64url') === grant.challenge;
  response.writeHead(good ? 200 : 400, { 'Content-Type': 'application/json' }).end(JSON.stringify(good ? { sub: 'sub-' + grant.person, name: grant.person } : {}));
};
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'chess-account-')); nexlink = createServer(handler); const provider = await listen(nexlink);
  // The address is only known once the host listens, so sign-in is attached through a late reference.
  let signIn; const { createGameHost, loadGame } = await import('@manaty/retro-museum-sdk/host'), { trainingSite } = await import('../solo/site.mjs'), site = await trainingSite();
  host = await createGameHost({ definitions: [await loadGame('dist/game.rmg.json')], requestHandler: async (request, response) => await signIn(request, response) || site(request, response) });
  const origin = await listen(host.server); url = origin + '/chess/';
  signIn = accounts({ clientId: 'chess-client', origin, store: fileStore(directory), web: provider, api: provider, clock: () => now });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await host?.close(); nexlink?.close(); await rm(directory, { recursive: true, force: true }); });

async function device(profile) {
  const context = await browser.newContext({ locale: 'fr-FR', viewport: { width: 390, height: 844 } }), page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message)); await page.goto(url);
  if (profile) { await page.evaluate(value => localStorage.setItem('chess-training', JSON.stringify(value)), profile); await page.reload(); }
  const local = () => page.evaluate(() => JSON.parse(localStorage.getItem('chess-training'))), openProfile = () => page.getByRole('button', { name: 'Profil', exact: true }).click();
  const signIn = async () => { if (await page.locator('#nav').isVisible()) await openProfile(); await page.getByRole('link', { name: 'Se connecter avec Nexlink' }).click(); await page.waitForURL(/\/chess\/$/); };
  return { context, page, errors, local, signIn, openProfile, close: async () => { assert.deepEqual(errors, []); await context.close(); } };
}
const until = async check => { for (let i = 0; i < 60; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); } assert.fail('timed out'); };
const mine = (elo, updated, extra) => ({ ...P.createProfile({ name: 'Ana', elo }), updated, ...extra });

test('sign in on a second device, play on both, sign out, erase everywhere', async () => {
  person = 'ana'; const one = await device(mine(900, 5, { days: ['2026-12-30'] })); await one.signIn(); await one.openProfile(); await one.page.getByText('Connecté : ana').waitFor();
  if (process.env.SHOTS) await one.page.screenshot({ path: `${process.env.SHOTS}/account-390.png`, fullPage: true });
  const two = await device(); await two.signIn(); await until(async () => (await two.local())?.elo === 900);
  assert.ok(await two.page.evaluate(() => !document.cookie)); // the session is out of reach of scripts
  // Progress on the second device reaches the first at its next visit.
  await two.page.evaluate(() => { const value = JSON.parse(localStorage.getItem('chess-training')); localStorage.setItem('chess-training', JSON.stringify({ ...value, elo: 950, days: ['2026-12-31'], updated: Date.now() })); });
  await two.page.reload(); await until(async () => (await two.local()).days.length === 2); await one.page.reload(); await until(async () => (await one.local()).elo === 950);
  assert.deepEqual((await one.local()).days, ['2026-12-30', '2026-12-31']);
  await two.openProfile(); await two.page.getByRole('button', { name: 'Se déconnecter' }).click(); await two.page.getByRole('heading', { name: 'Faisons connaissance' }).waitFor(); assert.equal(await two.local(), null);
  await two.signIn(); await until(async () => (await two.local())?.elo === 950);
  await two.openProfile(); await two.page.getByRole('button', { name: 'Effacer mes données' }).click(); await two.page.getByRole('button', { name: 'Oui' }).click(); await two.page.getByRole('heading', { name: 'Faisons connaissance' }).waitFor();
  await one.page.reload(); await one.openProfile(); await one.page.getByRole('link', { name: 'Se connecter avec Nexlink' }).waitFor(); // erased means erased: this device cannot send it back
  await one.close(); await two.close();
});
test('another person on the same device keeps their own progress', async () => {
  person = 'bo'; const first = await device(mine(1500, 9)); await first.signIn(); await until(async () => (await (await first.context.request.get(url + 'api/profile')).json()).profile?.elo === 1500); await first.close();
  const shared = await device(mine(700, 99)); await shared.signIn(); await shared.page.getByRole('button', { name: 'Ce n’est pas la mienne' }).click(); await until(async () => (await shared.local()).elo === 1500); await shared.close();
});
test('refusal, forged return and foreign writes change nothing', async () => {
  const one = await device(mine(800, 1)); consent = false; await one.signIn(); await one.page.getByText('Connexion annulée.').waitFor(); consent = true;
  const api = one.context.request, account = async () => (await api.get(url + 'api/account')).json();
  codes.set('stolen', { person: 'eve' }); await one.page.goto(url + 'api/return?code=stolen&state=guess'); await one.page.getByText('n’a pas abouti').waitFor(); assert.deepEqual(await account(), { available: true }); assert.ok(codes.get('stolen'));
  assert.equal((await api.get(url + 'api/profile')).status(), 401);
  await one.signIn(); await until(async () => (await account()).name === 'bo'); await one.page.getByRole('button', { name: 'C’est la mienne' }).click();
  assert.equal((await api.put(url + 'api/profile', { data: mine(1, 1), headers: { Origin: 'https://evil.example' } })).status(), 403);
  const origin = new URL(url).origin; assert.equal((await api.put(url + 'api/profile', { data: { version: 9 }, headers: { Origin: origin } })).status(), 400);
  assert.equal((await api.put(url + 'api/profile', { data: { ...mine(1, 1), pad: 'x'.repeat(500000) }, headers: { Origin: origin } })).status(), 413);
  const names = (await readdir(directory, { recursive: true })).join(' '); assert.doesNotMatch(names, /sub-|ana|bo\b/);
  now += 91 * 86400000; assert.deepEqual(await account(), { available: true }); now -= 91 * 86400000; await one.close();
});
test('without configuration there is no sign-in', async () => {
  const closed = accounts({}), sent = []; const response = { writeHead: status => sent.push(status), end: text => sent.push(text) };
  await closed({ method: 'GET', url: '/chess/api/account', headers: {} }, response); await closed({ method: 'GET', url: '/chess/api/login', headers: {} }, response);
  assert.deepEqual(sent, [200, '{"available":false}', 404, '{"available":false}']); assert.equal(await closed({ method: 'GET', url: '/chess/', headers: {} }, response), false);
});
