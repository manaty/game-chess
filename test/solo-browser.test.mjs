import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
let host, browser, url;
const launch = () => chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
before(async () => {
  // SITE_URL tests a running server, such as a release candidate.
  if (process.env.SITE_URL) { url = process.env.SITE_URL; browser = await launch(); return; }
  execFileSync(process.execPath, ['solo/build.mjs']); host = await (await import('../solo/serve.mjs')).createHost({ rooms: null });
  await new Promise(resolve => host.server.listen(0, resolve)); url = `http://localhost:${host.server.address().port}/chess/`; browser = await launch();
});
after(async () => { await browser?.close(); await host?.close(); });
async function open({ width = 1280, height = 800, profile, touch = false, at = url } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'fr-FR', hasTouch: touch }), page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  if (profile) await context.addInitScript(value => { if (!localStorage.getItem('chess-training')) localStorage.setItem('chess-training', value); }, JSON.stringify(profile));
  await page.goto(at); return { context, page, errors };
}
const click = (page, square) => page.locator(`.squares button[aria-label^="${square},"]`).click();
const begin = async (page, color = 'Blancs') => { await page.getByRole('button', { name: 'Jouer', exact: true }).click(); await page.getByRole('radio', { name: color, exact: true }).check(); await page.locator('form[data-form=setup] .primary').click(); };
const base = { version: 1, name: 'Test', elo: 800, puzzleElo: 800 };

test('first visit, real engine reply, reload keeps the game, resign updates the profile', async () => {
  const { page, errors, context } = await open();
  await page.getByLabel('Ton prénom').fill('Test <b>'); await page.getByRole('radio', { name: 'Je joue souvent' }).check(); await page.locator('form .primary').click();
  assert.match(await page.locator('h1').innerText(), /Test <b>/);
  await begin(page); await click(page, 'e2'); await click(page, 'e4');
  await page.waitForFunction(() => document.querySelectorAll('#moves li span')[2]?.textContent, null, { timeout: 20000 });
  assert.match(await page.locator('#coach').innerText(), /Meilleur coup|Excellent|Bon coup/);
  await page.reload(); await page.getByRole('button', { name: 'Reprendre la partie' }).click();
  assert.equal(await page.locator('#moves li span').nth(1).innerText(), 'e4');
  await page.getByRole('button', { name: 'Abandonner' }).click(); await page.getByRole('button', { name: 'Oui, abandonner' }).click();
  await page.getByRole('heading', { name: 'Perdu' }).waitFor();
  const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('chess-training')));
  assert.ok(saved.elo < 1200 && saved.games.length === 1); assert.deepEqual(errors, []); await context.close();
});
test('a blunder is explained, can be taken back, and comes back as an exercise', async () => {
  const { page, errors, context } = await open({ profile: base });
  // White to move in a saved game: Qh5 was met by ...Nf6, and Qxh7 would lose the queen.
  await page.evaluate(() => localStorage.setItem('chess-training-game', JSON.stringify({ bot: 800, color: 'w', coach: true, moves: ['e2e4', 'e7e5', 'd1h5', 'g8f6'], notes: [null, null, null, null], assisted: false, mistakes: 0 })));
  await page.reload(); await page.getByRole('button', { name: 'Reprendre la partie' }).click();
  await click(page, 'h5'); await click(page, 'h7'); await page.getByRole('button', { name: 'Reprendre le coup' }).waitFor({ timeout: 20000 });
  assert.match(await page.locator('#coach').innerText(), /Gaffe[\s\S]*la dame en h7/);
  await page.getByRole('button', { name: 'Reprendre le coup' }).click(); assert.match(await page.locator('[aria-label^="h5,"]').getAttribute('aria-label'), /dame/);
  await page.getByRole('button', { name: 'Exercices', exact: true }).click(); await page.getByRole('button', { name: 'Commencer : Revoir tes erreurs' }).click();
  assert.match(await page.locator('#coach').innerText(), /tu as joué Dxh7/); assert.deepEqual(errors, []); await context.close();
});
test('solving a puzzle raises the level, and dragging works', async () => {
  const rows = JSON.parse(await readFile('solo/data/puzzles.json', 'utf8')), { page, errors, context } = await open({ profile: base });
  await page.getByRole('button', { name: 'Exercices', exact: true }).click(); await page.getByRole('button', { name: 'Commencer : Fourchettes' }).click();
  const id = (await page.locator('.side > .small').innerText()).split(' ')[2], moves = rows.find(row => row[0] === id)[2].split(' ');
  for (let i = 1; i < moves.length; i += 2) {
    const [from, to] = [moves[i].slice(0, 2), moves[i].slice(2, 4)];
    await page.locator('#tools button:enabled').waitFor();
    const [a, b] = await Promise.all([from, to].map(square => page.locator(`.squares button[aria-label^="${square},"]`).boundingBox()));
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await page.mouse.up();
    if (i + 2 < moves.length) await page.waitForTimeout(700);
  }
  await page.getByText('Bravo').waitFor(); const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('chess-training')));
  assert.ok(saved.puzzleElo > 800 && saved.skills.fork.ok === 1); assert.deepEqual(errors, []); await context.close();
});
for (const [width, height] of [[320, 640], [390, 844], [1280, 720]]) test(`no sideways scroll and a whole board at ${width}x${height}`, async () => {
  const { page, context, errors } = await open({ width, height, profile: base, touch: width < 500 });
  for (const name of ['Aujourd’hui', 'Exercices', 'Profil']) { await page.getByRole('button', { name, exact: true }).click(); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name); }
  await begin(page, 'Noirs'); await page.locator('#tools button').first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const box = await page.locator('.board').boundingBox(); assert.ok(box.width > 240 && box.y + box.height <= height, JSON.stringify(box));
  if (process.env.SHOTS) { await page.waitForTimeout(2500); await page.screenshot({ path: `${process.env.SHOTS}/game-${width}.png` }); await page.getByRole('button', { name: 'Aujourd’hui', exact: true }).click(); await page.screenshot({ path: `${process.env.SHOTS}/home-${width}.png` }); await page.getByRole('button', { name: 'Exercices', exact: true }).click(); await page.screenshot({ path: `${process.env.SHOTS}/themes-${width}.png` }); }
  assert.deepEqual(errors, []); await context.close();
});

for (const [width, height] of [[1024, 690], [1133, 670], [1180, 746], [1366, 950]]) test(`iPad held sideways, ${width}x${height}: the board fills the height`, async () => {
  const { page, context } = await open({ width, height, profile: base, touch: true }); await begin(page);
  const board = await page.locator('.board').boundingBox(), side = await page.locator('.side').boundingBox();
  assert.ok(board.height >= height * 0.8, `board ${board.height}`); assert.ok(board.y + board.height <= height && side.y + side.height <= height, 'no scrolling'); await context.close();
});
test('sounds: heard when chosen, kept after a reload, silent when off', async () => {
  const { page, context } = await open({ profile: base });
  const spy = () => page.evaluate(() => { window.heard = 0; const start = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (at) { if (this.context.state === 'running') window.heard++; return start.call(this, at); }; });
  await spy(); await page.getByRole('button', { name: 'Profil', exact: true }).click();
  await page.getByRole('radio', { name: 'Buzzer' }).check(); await page.waitForFunction(() => window.heard > 0);
  await page.reload(); await spy(); await page.getByRole('button', { name: 'Profil', exact: true }).click(); assert.ok(await page.getByRole('radio', { name: 'Buzzer' }).isChecked());
  await page.getByRole('button', { name: 'Sons', exact: true }).click(); await begin(page); await click(page, 'e2'); await click(page, 'e4'); await page.waitForTimeout(300); assert.equal(await page.evaluate(() => window.heard), 0, 'off');
  await context.close();
});
test('two friends: invitation, moves, reload, mate, both ratings, review, rematch', async () => {
  const one = await open({ profile: { ...base, name: 'Ana' } }); await one.page.getByRole('button', { name: 'Jouer', exact: true }).click(); await one.page.getByRole('button', { name: 'Créer une invitation' }).click();
  const link = await one.page.locator('#link').inputValue(); assert.match(link, /\/chess\/#join=[a-z0-9]{12}$/);
  const two = await open({ at: link, width: 390, height: 844, touch: true }); await two.page.getByLabel('Ton prénom').fill('Bo'); await two.page.getByRole('button', { name: 'Rejoindre la partie' }).click();
  for (const { page } of [one, two]) await page.getByText(/À toi de jouer|À ton ami de jouer/).waitFor();
  assert.ok(await two.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOTS) await two.page.screenshot({ path: `${process.env.SHOTS}/live-390.png` });
  const oneWhite = await one.page.locator('#me i').getAttribute('class') === 'w', [white, black] = oneWhite ? [one, two] : [two, one];
  const move = async ({ page }, from, to) => { await page.locator('#coach', { hasText: 'À toi de jouer' }).waitFor(); await click(page, from); await click(page, to); };
  await move(white, 'f2', 'f3'); await move(black, 'e7', 'e5'); await white.page.locator('#coach', { hasText: 'À toi' }).waitFor();
  await white.page.reload(); await move(white, 'g2', 'g4'); await move(black, 'd8', 'h4');
  await white.page.getByText('par échec et mat').waitFor(); await black.page.getByText('Gagné !').waitFor();
  const read = ({ page }) => page.evaluate(() => JSON.parse(localStorage.getItem('chess-training'))), [loser, winner] = [await read(white), await read(black)];
  assert.ok(loser.elo < 800 && winner.elo > 800, `${loser.elo} ${winner.elo}`); assert.equal(loser.matches.length, 1);
  await white.page.getByRole('button', { name: 'Analyser avec le coach' }).click(); await white.page.getByText(/Précision : \d+ %\./).waitFor({ timeout: 20000 });
  const reviewed = await read(white); assert.ok(reviewed.mistakes.some(mistake => mistake.played === 'g2g4' && mistake.kind === 'allowedMate')); assert.equal(reviewed.games[0].friend, true);
  if (process.env.SHOTS) await one.page.screenshot({ path: `${process.env.SHOTS}/live-1280.png` });
  await black.page.getByRole('button', { name: 'Revanche' }).click(); await white.page.getByText(/La partie commence|À toi de jouer|À ton ami/).waitFor(); assert.equal(await white.page.locator('#moves li').count(), 0);
  const three = await open({ at: link, profile: base }); await three.page.getByRole('button', { name: 'Rejoindre la partie' }).click(); await three.page.getByText('a déjà ses deux joueurs').waitFor();
  for (const { context, errors } of [one, two, three]) { assert.deepEqual(errors, []); await context.close(); }
});
test('a dead invitation says so', async () => {
  const { page, context } = await open({ at: url + '#join=aaaaaaaaaaaa', profile: base });
  await page.getByRole('button', { name: 'Rejoindre la partie' }).click(); await page.getByText('n’est plus valable').waitFor(); await context.close();
});
