import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
let server, browser, url;
before(async () => {
  execFileSync(process.execPath, ['solo/build.mjs']); ({ server } = await import('../solo/serve.mjs'));
  await new Promise(resolve => server.listen(0, resolve)); url = `http://localhost:${server.address().port}/`; browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });
async function open({ width = 1280, height = 800, profile, touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'fr-FR', hasTouch: touch }), page = await context.newPage(), errors = []; page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  if (profile) await context.addInitScript(value => { if (!localStorage.getItem('chess-training')) localStorage.setItem('chess-training', value); }, JSON.stringify(profile));
  await page.goto(url); return { context, page, errors };
}
const click = (page, square) => page.locator(`.squares button[aria-label^="${square},"]`).click();
const begin = async (page, color = 'Blancs') => { await page.getByRole('button', { name: 'Jouer', exact: true }).click(); await page.getByRole('radio', { name: color, exact: true }).check(); await page.locator('form .primary').click(); };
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
  const rows = JSON.parse(await readFile('site/puzzles.json', 'utf8')), { page, errors, context } = await open({ profile: base });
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
