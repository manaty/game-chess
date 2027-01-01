import { parseFen, toFen, legalMoves, applyMove, findMove, san, outcome, repetitionKey, inCheck, squareName, squareIndex, uciOf, START_FEN } from './position.js';
import { classify, diagnose, tacticOf, scoreOf, winChance, styleOf } from './analysis.js';
import { LEVELS, nearestLevel, searchFor, pickMove } from './bot.js';
import * as P from './profile.js';
import { createEngine } from './engine.js';
import { createBoard, pieceImage } from './board.js';
import { t } from './i18n.js';
import * as Online from './online.js';

const $ = selector => document.querySelector(selector), main = $('#main'), dialog = $('#dialog');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ROOM_KEY = 'chess-training-room', ACCOUNT_KEY = 'chess-training-account', KEY = 'chess-training', GAME_KEY = 'chess-training-game', MARK = { best: '★', excellent: '✓', good: '✓', inaccuracy: '?!', mistake: '?', blunder: '??' };
const SKILL_NAME = skill => tr(skill === 'hanging' ? 'hangingName' : skill), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let language = (localGet('chess-training-language') || navigator.language || 'en').startsWith('fr') ? 'fr' : 'en';
let profile = null, page = 'home', board = null, game = null, session = null, puzzles = null, engine = null, warned = false, planDone = {}, account = null, syncTimer = 0, live = null, invited = null, rooms = null;
const tr = (key, values) => t(language, key, values);

function localGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function localSet(key, value) {
  try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { if (!warned) { warned = true; toast(tr('notSaved')); } }
}
const save = () => { profile.updated = Date.now(); localSet(KEY, JSON.stringify(profile)); syncSoon(); };
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
function toast(text) { const box = $('#toast'); box.textContent = text; box.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => box.classList.remove('show'), 4500); }
const fish = () => (engine ||= createEngine('engine/stockfish-19-lite-single.js'));
const loadPuzzles = async () => (puzzles ||= (await (await fetch('puzzles.json')).json()).map(([id, fen, moves, elo, skill]) => ({ id, fen, moves: moves.split(' '), elo, skill })));
const squareLabel = (name, piece) => `${name}, ${piece ? tr(piece.toLowerCase()) + ' ' + tr(piece === piece.toUpperCase() ? 'white' : 'black').toLowerCase() : tr('emptySquare')}`;

/** Opens the dialog; resolves with the value of the button pressed, or null on Escape. */
function ask(html) {
  dialog.innerHTML = `<form method="dialog" class="stack">${html}</form>`; dialog.returnValue = ''; dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue || null), { once: true }));
}
async function chooseMove(state, from, to) {
  const options = legalMoves(state).filter(move => move.from === from && move.to === to);
  if (options.length < 2) return options[0];
  const kind = await pickPromotion(state.turn);
  return options.find(move => move.promotion === kind);
}
const pickPromotion = color => ask(`<h2>${tr('choosePromotion')}</h2><div class="promo">${['q', 'r', 'b', 'n'].map(piece => `<button value="${piece}" aria-label="${tr(piece)}" style="background-image:url(${pieceImage(color === 'w' ? piece.toUpperCase() : piece)})"></button>`).join('')}</div>`);
const kingAt = state => (inCheck(state) ? state.board.indexOf(state.turn === 'w' ? 'K' : 'k') : null);

// ---------- pages ----------
function go(next) { page = next; if (next !== 'puzzle') session = null; render(); window.scrollTo(0, 0); }
function render() {
  document.documentElement.lang = language; document.title = tr('app');
  const tab = { puzzle: 'train', game: 'play', live: 'play' }[page] || page;
  $('#nav').hidden = !profile;
  $('#nav').innerHTML = `<strong>${tr('app')}</strong>${['home', 'play', 'train', 'profile'].map(key => `<button data-go="${key}" ${tab === key ? 'aria-current="page"' : ''}>${tr(key)}</button>`).join('')}<button class="lang" data-act="language">${tr('language')}</button>`;
  board = null;
  if (invited) return renderInvited();
  if (!profile) return renderWelcome();
  ({ home: renderHome, play: live ? renderLive : game ? renderGame : renderSetup, live: renderLive, game: renderGame, train: renderThemes, puzzle: renderPuzzle, profile: renderProfile })[page]();
}
function renderWelcome() {
  main.innerHTML = `<form class="page card" data-form="welcome"><h1>${tr('welcome')}</h1>
    <label class="field">${tr('yourName')}<input name="name" maxlength="30" autocomplete="given-name"></label>
    <fieldset class="choices"><legend>${tr('yourLevel')}</legend>${[400, 800, 1200, 1600].map((elo, i) => `<label><input type="radio" name="elo" value="${elo}" ${i ? '' : 'checked'}><span>${tr('level' + elo)}</span></label>`).join('')}</fieldset>
    <p class="soft">${tr('levelNote')}</p><button class="button primary big">${tr('start')}</button>${account?.available && !account.id ? `<p class="soft">${tr('already')} <a href="api/login">${tr('signIn')}</a></p>` : ''}</form>`;
}
function renderHome() {
  const done = planDone[today()] || {};
  const plan = P.dailyPlan(profile, Date.now()).map(step => {
    const id = step.kind + (step.skill || '');
    const [title, sub] = step.kind === 'mistakes' ? [tr('planMistakes'), tr('planMistakesSub', { n: step.count })] : step.kind === 'skill' ? [SKILL_NAME(step.skill), tr('planSkillSub', { n: step.count })] : [tr('planGame'), tr('planGameSub', { n: nearestLevel(profile.elo) })];
    return `<li><div><h2>${title}</h2><p class="soft">${sub}</p></div>${done[id] ? `<span class="done">✓ ${tr('done')}</span>` : `<button class="button primary" data-act="step" data-kind="${step.kind}" data-skill="${step.skill || ''}" data-count="${step.count || 0}" aria-label="${tr('start')} : ${title}">${tr('start')}</button>`}</li>`;
  }).join('');
  main.innerHTML = `<div class="page"><header><h1>${profile.name ? esc(tr('hello', { name: profile.name })) : tr('helloAnon')}</h1><p class="soft">${tr('planIntro')}</p></header>
    ${game || live ? `<button class="button primary big" data-go="play">${tr('resume')}</button>` : ''}<ol class="plan">${plan}</ol>${numbers()}</div>`;
}
const numbers = () => `<div class="numbers"><span><b>${profile.elo}</b><span class="soft">Elo</span></span><span><b>${profile.puzzleElo}</b><span class="soft">${tr('puzzleElo')}</span></span><span><b>${profile.days.length}</b><span class="soft">${tr('days')}</span></span></div>`;
function renderSetup() {
  const level = nearestLevel(profile.elo);
  main.innerHTML = `<div class="page"><h1>${tr('newGame')}</h1>
    <form class="card" data-form="friend" id="friend" hidden><h2>${tr('friend')}</h2><p class="soft">${tr('friendNote')}</p>
    <fieldset class="choices"><legend>${tr('minutes')}</legend>${[3, 5, 10].map(n => `<label><input type="radio" name="minutes" value="${n}" ${n === 10 ? 'checked' : ''}><span>${n}</span></label>`).join('')}</fieldset><button class="button primary">${tr('createInvite')}</button></form>
    <form class="card" data-form="setup"><h2>${tr('robot')}</h2>
    <fieldset class="choices"><legend>${tr('opponent')}</legend>${LEVELS.map(elo => `<label><input type="radio" name="bot" value="${elo}" ${elo === level ? 'checked' : ''}><span>${elo}${elo === level ? ` · ${tr('suggested')}` : ''}</span></label>`).join('')}</fieldset>
    <fieldset class="choices"><legend>${tr('color')}</legend>${['w', 'b', 'random'].map((color, i) => `<label><input type="radio" name="color" value="${color}" ${i === 2 ? 'checked' : ''}><span>${tr({ w: 'white', b: 'black' }[color] || color)}</span></label>`).join('')}</fieldset>
    <label class="check"><input type="checkbox" name="coach" checked><span><b>${tr('coachOn')}</b><br><span class="soft small">${tr('coachOnNote')}</span></span></label>
    <button class="button primary big">${tr('start')}</button></form></div>`;
  (rooms ||= Online.available()).then(ok => { if (!ok) rooms = null; const card = $('#friend'); if (card) card.hidden = !ok; });
}
function renderThemes() {
  main.innerHTML = `<div class="page"><header><h1>${tr('train')}</h1><p class="soft">${tr('chooseTheme')}</p></header>
    <ol class="plan"><li><div><h2>${tr('allThemes')}</h2></div><button class="button primary" data-act="step" data-kind="skill" data-count="10" aria-label="${tr('start')} : ${tr('allThemes')}">${tr('start')}</button></li>
    <li><div><h2>${tr('planMistakes')}</h2><p class="soft">${tr('planMistakesSub', { n: P.dueMistakes(profile, Date.now()).length })}</p></div><button class="button" data-act="step" data-kind="mistakes" aria-label="${tr('start')} : ${tr('planMistakes')}">${tr('start')}</button></li>
    ${P.SKILLS.map(skill => `<li><div><h2>${SKILL_NAME(skill)}</h2><p class="soft">${tr(skill + 'Idea')}</p></div><button class="button" data-act="step" data-kind="skill" data-skill="${skill}" data-count="5" aria-label="${tr('start')} : ${SKILL_NAME(skill)}">${tr('start')}</button></li>`).join('')}</ol></div>`;
}
function renderProfile() {
  const style = P.style(profile);
  const lines = style ? [tr(style.temper), tr(style.pace), style.castles < 0.5 && tr('adviceCastle'), style.earlyQueen > 0.4 && tr('adviceQueen')].filter(Boolean) : [tr('styleWait')];
  main.innerHTML = `<div class="page"><h1>${esc(profile.name) || tr('profile')}</h1>${numbers()}
    <section class="card"><h2>${tr('skills')}</h2>${P.SKILLS.map(skill => { const entry = profile.skills[skill], known = P.evidence(entry) >= 2.5, value = Math.round(P.mastery(entry) * 100); return `<div class="bar"><span>${SKILL_NAME(skill)}</span><i style="--w:${known ? value : 0}%"></i><small>${known ? value + ' %' : tr('notYet')}</small></div>`; }).join('')}</section>
    <section class="card"><h2>${tr('styleTitle')}</h2>${lines.map(line => `<p>${line}</p>`).join('')}</section>
    <section class="card"><h2>${tr('recent')}</h2>${profile.games.length ? `<table class="history">${profile.games.slice(-10).reverse().map(entry => `<tr><td>${new Date(entry.at).toLocaleDateString(language)}</td><td>${tr(entry.score === 1 ? 'win' : entry.score ? 'draw' : 'loss')}</td><td>${tr(entry.friend ? 'friendName' : 'robot')} ${entry.bot}</td><td>${Math.round(entry.accuracy)} %</td></tr>`).join('')}</table>` : `<p class="soft">${tr('noGames')}</p>`}</section>
    ${accountCard()}<section class="card"><h2>${tr('backup')}</h2><p class="soft">${tr(account?.id ? 'backupOnline' : 'backupNote')}</p><div class="row"><button class="button" data-act="export">${tr('exportFile')}</button><button class="button" data-act="import">${tr('importFile')}</button></div><input type="file" id="file" accept="application/json,.json" hidden></section></div>`;
}
const arena = (top, bottom, side) => `<div class="arena"><div><div class="seat">${top}</div><div id="board"></div><div class="seat">${bottom}</div></div><aside class="side">${side}</aside></div>`;

// ---------- the same profile on every device ----------
const accountCard = () => !account?.available ? '' : `<section class="card"><h2>${tr('account')}</h2>${account.id
  ? `<p>${esc(tr('signedIn', { name: account.name || 'Nexlink' }))}</p><div class="row"><button class="button" data-act="signout">${tr('signOut')}</button><button class="button" data-act="erase">${tr('erase')}</button></div>`
  : `<p class="soft">${tr('accountNote')}</p><div class="row"><a class="button primary" href="api/login">${tr('signIn')}</a></div>`}</section>`;
async function remote(method, path, body) {
  const response = await fetch('api/' + path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!response.ok) throw Object.assign(Error('account'), { status: response.status });
  return response.json();
}
function adopt(next) { profile = P.restoreProfile(next); localSet(KEY, JSON.stringify(profile)); }
function syncSoon() { if (!account?.ready) return; clearTimeout(syncTimer); syncTimer = setTimeout(sync, 1500); }
async function sync() {
  const id = account?.id; if (!account?.ready || !profile) return true; clearTimeout(syncTimer);
  try { const { profile: saved } = await remote('PUT', 'profile', profile); if (account?.id === id && profile) adopt(P.mergeProfiles(P.restoreProfile(saved), profile)); return true; }
  catch (error) { if (error.status === 401) { account = { available: true }; toast(tr('signedOut')); if (page === 'profile') render(); } return false; } // offline: the next save tries again
}
async function openAccount() {
  try { account = await remote('GET', 'account'); } catch { return; }
  if (!account.id) { if (page === 'profile' || !profile) render(); return; }
  try {
    const { profile: saved } = await remote('GET', 'profile'), owner = localGet(ACCOUNT_KEY);
    if (saved) {
      const mine = P.restoreProfile(saved), keep = profile && (owner === account.id || (!owner && await ask(`<h2>${tr('joinTitle')}</h2><p>${tr('joinNote')}</p><div class="row"><button class="button primary" value="yes">${tr('joinYes')}</button><button class="button" value="no">${tr('joinNo')}</button></div>`) === 'yes'));
      adopt(keep ? P.mergeProfiles(mine, profile) : mine);
    } else if (owner && owner !== account.id) { profile = null; localSet(KEY, null); }
    localSet(ACCOUNT_KEY, account.id); account.ready = true; // from here on, this device's progress is this person's
    if (profile) { if (!profile.name) profile.name = account.name; await sync(); }
  } catch { toast(tr('offline')); }
  if (['home', 'profile'].includes(page) || !profile) render();
}
async function forgetDevice(method, path) {
  try { if (path === 'logout' && !await sync()) throw Error('unsaved'); await remote(method, path, {}); } catch { return toast(tr('offline')); }
  account = { available: true }; profile = null; game = null; leaveRoom(); for (const key of [KEY, GAME_KEY, ACCOUNT_KEY]) localSet(key, null); page = 'home'; render();
}

// ---------- a game against the robot ----------
function startGame({ bot, color, coach }) {
  game = { bot, color: color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color, coach, moves: [], notes: [], assisted: false, mistakes: 0, flip: null };
  rebuild(); page = 'game'; render(); nextTurn();
}
/** States are derived from the move list, so a saved game only needs its moves. */
function rebuild() {
  game.states = [parseFen(START_FEN)]; for (const uci of game.moves) game.states.push(applyMove(game.states.at(-1), findMove(game.states.at(-1), uci)));
  game.run = (game.run || 0) + 1; game.message = null; game.pending = null; game.hint = null; game.badge = null; game.over = null;
}
const position = () => game.states.at(-1);
const gameEnd = () => outcome(position(), game.states.map(repetitionKey));
function storeGame() {
  if (!game || game.over) return localSet(GAME_KEY, null);
  const { bot, color, coach, moves, notes, assisted, mistakes } = game; localSet(GAME_KEY, JSON.stringify({ bot, color, coach, moves, notes, assisted, mistakes }));
}
function restoreGame() {
  try {
    const saved = JSON.parse(localGet(GAME_KEY)); if (!saved) return;
    if (!LEVELS.includes(saved.bot) || !['w', 'b'].includes(saved.color) || !Array.isArray(saved.moves) || !Array.isArray(saved.notes)) throw Error('badGame');
    game = { ...saved, flip: null }; rebuild();
  } catch { game = null; localSet(GAME_KEY, null); }
}
function renderGame() {
  const mine = `<i class="${game.color}"></i><span>${esc(profile.name) || tr('profile')} <small>${profile.elo}</small></span>`, other = `<i class="${game.color === 'w' ? 'b' : 'w'}"></i><span>${tr('robot')} <small>${tr('about', { n: game.bot })}</small></span>`;
  main.innerHTML = arena(other, mine, `<div class="coach" id="coach" aria-live="polite"></div><ol class="moves" id="moves" aria-label="${tr('moves')}" tabindex="0"></ol><div class="row" id="tools"></div>`);
  board = createBoard($('#board'), { onMove: playerMove, label: squareLabel }); paintGame();
}
function paintGame() {
  if (!board || !$('#coach')) return;
  const state = position(), last = game.moves.at(-1), myTurn = state.turn === game.color && !game.over && !game.pending && !game.busy;
  board.set({ board: state.board, flip: game.flip ?? game.color === 'b', legal: myTurn ? legalMoves(state) : [], last: last && [squareIndex(last.slice(0, 2)), squareIndex(last.slice(2, 4))], check: kingAt(state), hint: game.hint?.square, arrows: game.hint?.arrow ? [game.hint.arrow] : [], badge: game.badge });
  const message = game.message, text = game.over ? '' : state.turn === game.color && !game.pending ? tr('yourTurn') : tr(game.pending ? 'checking' : 'thinking');
  $('#coach').innerHTML = (message ? `<b><span class="dot g-${message.grade}">${MARK[message.grade]}</span>${tr(message.grade)}</b>${message.lines.map(line => `<p>${esc(line)}</p>`).join('')}` : '') +
    (game.decide ? `<div class="row"><button class="button primary" data-act="takeback">${tr('takeBack')}</button><button class="button" data-act="goon">${tr('goOn')}</button></div>` : game.hint ? `<p>${esc(game.hint.text)}</p>` : `<p>${text}</p>`);
  const words = game.moves.map((uci, i) => san(game.states[i], findMove(game.states[i], uci), language));
  $('#moves').innerHTML = words.reduce((rows, word, i) => { if (i % 2 === 0) rows.push([]); rows.at(-1).push(word); return rows; }, []).map((row, i) => `<li><span>${i + 1}.</span><span>${row[0]}</span><span>${row[1] || ''}</span></li>`).join('');
  $('#moves').scrollTop = 1e6;
  $('#tools').innerHTML = game.over ? `<button class="button primary" data-act="new">${tr('newGame')}</button>` : `<button class="button" data-act="hint" ${myTurn ? '' : 'disabled'}>${tr('hint')}</button><button class="button" data-act="flip">${tr('flip')}</button><button class="button" data-act="resign">${tr('resign')}</button>`;
}
const study = state => fish().analyse(toFen(state), { depth: 12, multipv: 3 });
function trouble(error) { console.error(error); toast(tr('engineFailed')); }

async function nextTurn() {
  const current = game, run = game.run, end = gameEnd();
  if (end) return finishGame(end);
  storeGame();
  if (position().turn === game.color) {
    game.busy = false; game.since = Date.now(); game.before = study(position()); game.before.catch(() => {}); return paintGame();
  }
  game.busy = true; paintGame();
  try {
    const [lines] = await Promise.all([fish().analyse(toFen(position()), searchFor(game.bot)), wait(500)]);
    if (game !== current || run !== game.run || game.over) return;
    pushMove(pickMove(lines, game.bot)); game.notes.push(null); game.badge = null; game.busy = false; nextTurn();
  } catch (error) { trouble(error); }
}
function pushMove(uci) { const state = position(); game.moves.push(uci); game.states.push(applyMove(state, findMove(state, uci))); }

async function playerMove(from, to) {
  const current = game, run = game.run, before = position(), move = await chooseMove(before, from, to);
  if (!move || game !== current || run !== game.run || position() !== before) return board?.set && paintGame();
  const seconds = Math.round((Date.now() - (game.since || Date.now())) / 1000);
  pushMove(uciOf(move)); game.hint = null; game.badge = null; game.message = null; game.pending = true; paintGame();
  const after = position(), end = gameEnd();
  const note = { piece: move.piece.toLowerCase(), capture: Boolean(move.capture || move.epCapture), check: inCheck(after), castle: Boolean(move.castle), seconds, accuracy: 100 };
  try {
    const lines = await game.before, replies = end ? [] : await study(after);
    if (game !== current || run !== game.run || game.over) return;
    judge(before, move, lines, replies, end, note);
  } catch (error) { if (game === current) { game.pending = false; trouble(error); } return; }
  game.notes.push(note); game.pending = false;
  if (game.decide) { storeGame(); return paintGame(); }
  nextTurn();
}
function rememberMistake(before, played, lines, why) {
  const good = lines.filter(line => winChance(scoreOf(lines[0])) - winChance(scoreOf(line)) < 5).map(line => line.uci);
  P.addMistake(profile, { fen: toFen(before), good, played, skill: why.skill, kind: why.kind }, Date.now());
}
function judge(before, move, lines, replies, end, note) {
  const best = lines[0], uci = uciOf(move), played = end ? (end.winner ? 10000 : 0) : -scoreOf(replies[0]), isBest = uci === best.uci || end?.reason === 'checkmate';
  const { grade, accuracy } = classify(scoreOf(best), played, isBest), bad = grade === 'mistake' || grade === 'blunder';
  note.accuracy = accuracy;
  const show = (key, found) => tr(key, { ...found, piece: found.piece && tr(found.piece) });
  const text = [];
  if (bad || grade === 'inaccuracy') {
    const why = diagnose(before, move, best, replies[0]);
    text.push(show(why.kind, why));
    if (bad) {
      if (why.skill) P.noteSkill(profile, why.skill, false);
      rememberMistake(before, uci, lines, why); game.mistakes++; save();
      if (!game.coach || end) text.push(tr('better', { move: san(before, findMove(before, best.uci), language) }));
    }
  } else {
    const tactic = (isBest || grade === 'best') && tacticOf(before, move, best.mate);
    if (tactic) { P.noteSkill(profile, tactic.skill, true); save(); text.push(show({ mate: 'whyBestMate', capture: 'whyBestCapture', fork: 'whyBestFork' }[tactic.kind], tactic)); }
  }
  if (!game.coach) return;
  game.message = { grade, lines: text }; game.badge = { index: move.to, grade, text: MARK[grade] }; game.decide = bad && !end;
}
function takeBack() {
  if (!game?.decide) return;
  game.moves.pop(); game.notes.pop(); game.assisted = true; game.decide = false; const message = game.message; rebuild(); game.message = message; nextTurn();
}
async function showHint() {
  const current = game, run = game.run, state = position();
  if (!game || game.over || game.busy || game.pending || state.turn !== game.color) return;
  try {
    const [best] = await game.before; if (game !== current || run !== game.run || position() !== state) return;
    const move = findMove(state, best.uci); game.assisted = true;
    game.hint = game.hint ? { square: move.from, arrow: [move.from, move.to], text: tr('hintMove', { move: san(state, move, language) }) } : { square: move.from, text: tr('hintPiece') };
    storeGame(); paintGame();
  } catch (error) { trouble(error); }
}
async function finishGame(end) {
  const score = end.winner ? Number(end.winner === game.color) : 0.5, before = profile.elo, own = game.notes.filter(Boolean);
  game.over = end; game.busy = false; game.decide = false; game.pending = false;
  const change = game.assisted ? 0 : P.rateGame(profile, game.bot, score), accuracy = own.length ? own.reduce((sum, note) => sum + note.accuracy, 0) / own.length : 0;
  P.addGame(profile, { at: Date.now(), color: game.color, bot: game.bot, score, change, accuracy, moves: game.moves, style: styleOf(own) });
  P.markDay(profile, today()); finishStep('game'); save(); storeGame(); paintGame();
  const answer = await ask(`<h2>${tr(score === 1 ? 'win' : score ? 'draw' : 'loss')}</h2><p class="soft">${tr(end.reason)}</p><p>${tr('accuracy')} : <b>${Math.round(accuracy)} %</b></p>
    <p>${game.assisted ? tr('unrated') : tr('eloChange', { before, after: profile.elo })}</p>${game.mistakes ? `<p>${tr('toReview', { n: game.mistakes })}</p><button class="button primary" value="review">${tr('reviewNow')}</button>` : ''}<button class="button" value="new">${tr('newGame')}</button>`);
  if (answer === 'review') { game = null; startSession('mistakes', null, 5); } else if (answer === 'new') { game = null; go('play'); }
}
function finishStep(id) { const day = today(); planDone = { [day]: { ...planDone[day], [id]: true } }; localSet('chess-training-plan', JSON.stringify(planDone)); }

// ---------- a game with a friend ----------
const roomToken = id => localGet('chess-room-' + id);
const inviteLink = () => `${location.origin}${location.pathname}#join=${live.room}`;
const clockText = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function roomTrouble(error) { toast(tr(error.status === 404 || error.status === 401 ? 'expired' : error.status === 409 ? 'roomFull' : 'offline')); }
async function openRoom(id) {
  const joined = await Online.joinRoom(id, { name: profile.name, avatar: null, chessElo: profile.elo }, roomToken(id));
  localSet('chess-room-' + id, joined.token); localSet(ROOM_KEY, id); live?.link.close();
  const current = live = { room: id, party: null, online: false, moves: [], key: '', match: null, flip: null };
  live.link = Online.connect({ room: id, token: joined.token, language,
    onState: party => { if (live === current) liveState(party); },
    onLink: online => { if (live === current) { live.online = online; live.key = ''; paintLive(); } },
    onEnd: reason => { if (live === current) { leaveRoom(reason !== 'elsewhere'); toast(tr(reason)); } } });
  invited = null; go('live');
}
function leaveRoom(forget = true) {
  if (!live) return; const id = live.room; live.link.close(); live = null; localSet(ROOM_KEY, null); if (forget) localSet('chess-room-' + id, null);
  if (page === 'live' || page === 'play') go('play');
}
function liveState(party) {
  const duel = party.community;
  if (party.id !== live.match) { live.match = party.id; live.moves = []; live.report = null; live.sending = false; live.flip = null; }
  live.party = party;
  if (duel) live.moves = Online.mergeHistory(live.moves, duel.history.map(move => move.m));
  const rating = duel?.ratings?.find(entry => entry.id === party.you);
  if (rating && P.rateMatch(profile, party.id, rating.delta)) { P.markDay(profile, today()); save(); }
  paintLive();
}
function renderInvited() {
  $('#nav').hidden = true;
  main.innerHTML = `<form class="page card" data-form="join"><h1>${tr('invited')}</h1>${profile ? '' : `<label class="field">${tr('yourName')}<input name="name" maxlength="30" autocomplete="given-name"></label>
    <fieldset class="choices"><legend>${tr('yourLevel')}</legend>${[400, 800, 1200, 1600].map((elo, i) => `<label><input type="radio" name="elo" value="${elo}" ${i === 1 ? 'checked' : ''}><span>${tr('level' + elo)}</span></label>`).join('')}</fieldset>`}<button class="button primary big">${tr('joinGame')}</button></form>`;
}
function renderLive() {
  if (!live) return go('play');
  live.key = ''; live.screen = null; main.innerHTML = ''; paintLive();
}
function paintLive() {
  if (!live || !['live', 'play'].includes(page) || invited) return;
  const { party } = live, duel = party?.community, screen = duel ? 'game' : 'wait';
  if (live.screen !== screen) {
    live.screen = screen; live.key = ''; board = null;
    main.innerHTML = screen === 'wait' ? `<section class="page card"><h1>${tr('inviteTitle')}</h1><p>${tr('inviteNote')}</p><label class="field">${tr('inviteLink')}<input id="link" readonly value="${esc(inviteLink())}"></label>
      <div class="row"><button class="button primary" data-act="copy">${tr('copy')}</button>${navigator.share ? `<button class="button" data-act="share">${tr('share')}</button>` : ''}<button class="button" data-act="leave">${tr('leave')}</button></div><p class="soft" id="wait" role="status"></p></section>`
      : arena('<span id="foe"></span><output class="clock" id="foe-clock"></output>', '<span id="me"></span><output class="clock" id="my-clock"></output>', `<div class="coach" id="coach" aria-live="polite"></div><ol class="moves" id="moves" aria-label="${tr('moves')}" tabindex="0"></ol><div class="row" id="tools"></div>`);
    if (screen === 'game') board = createBoard($('#board'), { onMove: liveMove, label: squareLabel });
  }
  if (screen === 'wait') { $('#wait').textContent = tr(live.online ? 'waitingFriend' : 'reconnecting'); return; }
  const me = duel.players.find(player => player.id === party.you), foe = duel.players.find(player => player !== me), color = me?.color || 'w', over = Boolean(duel.reason) || party.phase === 'ended';
  for (const [id, side] of [['#my-clock', color], ['#foe-clock', color === 'w' ? 'b' : 'w']]) {
    const ms = side === 'w' ? duel.whiteMs : duel.blackMs, text = clockText(ms), element = $(id);
    if (element.textContent !== text) element.textContent = text;
    element.classList.toggle('running', party.phase === 'playing' && duel.turn === side); element.classList.toggle('low', ms < 20000);
  }
  const key = JSON.stringify([duel.board, duel.turn, party.phase, duel.reason, live.online, live.sending, live.flip, live.report, live.progress, party.players.map(player => [player.name, player.connected])]);
  if (key === live.key) return; live.key = key;
  const person = (player, mine) => { const info = party.players.find(entry => entry.id === player?.id); return `<i class="${player?.color}"></i><span>${esc(info?.name) || tr(mine ? 'profile' : 'friendName')} <small>${duel.ratings?.find(entry => entry.id === player?.id)?.after ?? player?.elo ?? ''}</small></span>`; };
  $('#foe').innerHTML = person(foe, false); $('#me').innerHTML = person(me, true);
  const myTurn = me && live.online && !live.sending && party.phase === 'playing' && !over && duel.turn === color, pieces = [...duel.board].map(piece => (piece === '.' ? '' : piece));
  board.set({ board: pieces, flip: live.flip ?? color === 'b', legal: myTurn ? duel.legal.map(uci => ({ from: squareIndex(uci.slice(0, 2)), to: squareIndex(uci.slice(2, 4)) })) : [], last: duel.lastMove && [squareIndex(duel.lastMove.from), squareIndex(duel.lastMove.to)], check: duel.check ? pieces.indexOf(duel.turn === 'w' ? 'K' : 'k') : null });
  const rating = duel.ratings?.find(entry => entry.id === party.you), result = !duel.winner ? 'draw' : duel.winner === party.you ? 'win' : 'loss';
  $('#coach').innerHTML = over ? `<b>${tr(me ? result : 'done')}</b><p>${tr(duel.reason || 'timeUp')}</p>${rating ? `<p>${tr('eloChange', { before: rating.before, after: rating.after })}</p>` : ''}${live.report ? `<p>${esc(live.report)}</p>` : live.progress != null ? `<p>${tr('analysing', { n: live.progress })}</p>` : ''}`
    : `<p>${tr(!live.online ? 'reconnecting' : !me ? 'roomFull' : party.phase === 'intro' ? 'starting' : party.phase === 'paused' ? 'pausedGame' : duel.turn === color ? 'yourTurn' : 'friendTurn')}</p>`;
  const words = liveWords();
  $('#moves').innerHTML = words.reduce((rows, word, i) => { if (i % 2 === 0) rows.push([]); rows.at(-1).push(word); return rows; }, []).map((row, i) => `<li><span>${i + 1}.</span><span>${row[0]}</span><span>${row[1] || ''}</span></li>`).join(''); $('#moves').scrollTop = 1e6;
  $('#tools').innerHTML = over || !me ? `${me && liveStates() ? `<button class="button primary" data-act="analyse" ${live.report || live.progress != null ? 'disabled' : ''}>${tr('analyse')}</button>` : ''}${me ? `<button class="button" data-act="rematch" ${foe && party.players.find(player => player.id === foe.id)?.connected ? '' : 'disabled'}>${tr('rematch')}</button>` : ''}<button class="button" data-act="leave">${tr('leave')}</button>`
    : `<button class="button" data-act="liveflip">${tr('flip')}</button><button class="button" data-act="liveresign" ${party.phase === 'playing' ? '' : 'disabled'}>${tr('resign')}</button>${party.phase === 'paused' ? `<button class="button" data-act="leave">${tr('leave')}</button>` : ''}`;
}
/** Every position of the match, or null when our move list has a gap. */
function liveStates() {
  const states = [parseFen(START_FEN)];
  for (const uci of live.moves) { const move = findMove(states.at(-1), uci); if (!move) return null; states.push(applyMove(states.at(-1), move)); }
  return states.at(-1).board.map(piece => piece || '.').join('') === live.party.community.board ? states : null;
}
function liveWords() { const states = liveStates(); return states ? live.moves.map((uci, i) => san(states[i], findMove(states[i], uci), language)) : live.moves; }
async function liveMove(from, to) {
  const current = live, { party } = live, duel = party.community;
  let options = duel.legal.filter(uci => uci.startsWith(squareName(from) + squareName(to))), promotion;
  if (options.length > 1) { const color = duel.turn; promotion = await pickPromotion(color); if (!promotion) { current.key = ''; return paintLive(); } }
  if (live !== current || live.match !== party.id) return;
  live.sending = true; paintLive();
  try { await live.link.send('move', { from: squareName(from), to: squareName(to), ...(promotion ? { promotion } : {}) }, party.id); }
  catch (error) { if (error.message !== 'closed') toast(tr('offline')); }
  // The next state carries the move; unlock a moment later so the old position can't be played twice.
  setTimeout(() => { if (live === current) { live.sending = false; paintLive(); } }, 150);
}
/** After the game only: the coach looks at the player's own moves. */
async function analyseLive() {
  const current = live, states = liveStates(), { party } = live, duel = party.community, me = duel.players.find(player => player.id === party.you), foe = duel.players.find(player => player !== me);
  if (!states || live.progress != null || live.report) return;
  const moves = [...live.moves], own = moves.map((uci, i) => i).filter(i => states[i].turn === me.color), notes = [], reviewed = party.id; let mistakes = 0;
  live.progress = 0; paintLive();
  try {
    for (const i of own) {
      const before = states[i], after = states[i + 1], move = findMove(before, moves[i]), end = outcome(after);
      const lines = await fish().analyse(toFen(before), { depth: 10, multipv: 3 }), replies = end ? [] : await fish().analyse(toFen(after), { depth: 10 });
      const isBest = moves[i] === lines[0].uci || end?.reason === 'checkmate', played = end ? (end.winner ? 10000 : 0) : -scoreOf(replies[0]), { grade, accuracy } = classify(scoreOf(lines[0]), played, isBest);
      notes.push({ piece: move.piece.toLowerCase(), capture: Boolean(move.capture || move.epCapture), check: inCheck(after), castle: Boolean(move.castle), seconds: 0, accuracy });
      if (grade === 'mistake' || grade === 'blunder') { const why = diagnose(before, move, lines[0], replies[0]); if (why.skill) P.noteSkill(profile, why.skill, false); rememberMistake(before, moves[i], lines, why); mistakes++; }
      else if (isBest) { const tactic = tacticOf(before, move, lines[0].mate); if (tactic) P.noteSkill(profile, tactic.skill, true); }
      if (live === current && live.match === reviewed) { live.progress = Math.round(notes.length / own.length * 100); paintLive(); }
    }
    const accuracy = notes.length ? notes.reduce((sum, note) => sum + note.accuracy, 0) / notes.length : 0, rating = duel.ratings?.find(entry => entry.id === party.you);
    P.addGame(profile, { at: Date.now(), color: me.color, bot: foe.elo, friend: true, score: duel.winner ? Number(duel.winner === party.you) : 0.5, change: rating?.delta || 0, accuracy, moves, style: styleOf(notes) }); save();
    if (live === current && live.match === reviewed) live.report = tr('analysed', { accuracy: Math.round(accuracy), n: mistakes });
  } catch (error) { trouble(error); }
  if (live === current) { live.progress = null; paintLive(); }
}

// ---------- puzzles and own mistakes ----------
async function startSession(kind, skill, count) {
  if (kind === 'mistakes' && !P.dueMistakes(profile, Date.now()).length) return toast(tr('noMistakes'));
  try { if (kind === 'skill') await loadPuzzles(); } catch (error) { return trouble(error); }
  session = { kind, skill, count: kind === 'mistakes' ? Math.min(count || 10, P.dueMistakes(profile, Date.now()).length) : count, index: 0, ok: 0 };
  page = 'puzzle'; nextPuzzle();
}
function nextPuzzle() {
  if (session.index >= session.count) {
    P.markDay(profile, today()); finishStep(session.kind + (session.skill || '')); save(); toast(tr('sessionDone', { ok: session.ok, n: session.count })); return go('home');
  }
  session.index++; const now = Date.now(); let task;
  if (session.kind === 'mistakes') { const mistake = P.dueMistakes(profile, now)[0]; if (!mistake) { session.index = session.count; return nextPuzzle(); } task = { fen: mistake.fen, mistake, moves: [mistake.good[0]], skill: mistake.skill, step: 0 }; }
  else { const puzzle = P.pickPuzzle(puzzles, profile, session.skill); P.markSeen(profile, puzzle.id); task = { ...puzzle, step: 1 }; }
  task.state = parseFen(task.fen); task.color = task.step ? (task.state.turn === 'w' ? 'b' : 'w') : task.state.turn; task.failed = false; task.status = 'play';
  session.task = task; render(); window.scrollTo(0, 0);
  if (task.step) setTimeout(() => { if (session?.task === task) advance(task, task.moves[0]); }, 600);
}
function advance(task, uci) { task.state = applyMove(task.state, findMove(task.state, uci)); task.last = uci; task.ready = true; paintPuzzle(); }
function renderPuzzle() {
  const { task, index, count } = session;
  main.innerHTML = arena(`<span>${index} / ${count}</span>`, `<i class="${task.color}"></i><span>${tr(task.color === 'w' ? 'white' : 'black')}</span>`,
    `<h2>${task.mistake ? tr('planMistakes') : SKILL_NAME(task.skill)}</h2>${task.skill ? `<p class="soft">${tr(task.skill + 'Idea')}</p>` : ''}<div class="coach" id="coach" aria-live="polite"></div><div class="row" id="tools"></div>${task.id ? `<p class="small soft">${tr('source')} ${esc(task.id)} · ${task.elo}</p>` : ''}`);
  if (!task.step) task.ready = true;
  board = createBoard($('#board'), { onMove: puzzleMove, label: squareLabel }); paintPuzzle();
}
function paintPuzzle() {
  const { task } = session, over = task.status === 'solved' || task.status === 'shown', last = task.last;
  board.set({ board: task.state.board, flip: task.color === 'b', legal: task.ready && !over && task.state.turn === task.color ? legalMoves(task.state) : [], last: last && [squareIndex(last.slice(0, 2)), squareIndex(last.slice(2, 4))], check: kingAt(task.state) });
  const start = task.mistake ? tr('findBetter', { move: san(parseFen(task.fen), findMove(parseFen(task.fen), task.mistake.played), language) }) : tr('findBest');
  $('#coach').innerHTML = `<p>${esc({ play: start, more: tr('keepGoing'), wrong: tr('wrong'), solved: tr('solved'), shown: task.answer }[task.status])}</p>`;
  $('#tools').innerHTML = over ? `<button class="button primary" data-act="next">${tr(session.index < session.count ? 'next' : 'finish')}</button>` : `<button class="button" data-act="solution" ${task.ready ? '' : 'disabled'}>${tr('showSolution')}</button>`;
  if (over) $('#tools button').focus({ preventScroll: true });
}
/** Only the first answer counts; later tries are for learning. */
function settle(task, success) {
  if (task.settled) return; task.settled = true;
  if (success) session.ok++;
  if (task.skill) P.noteSkill(profile, task.skill, success);
  if (task.mistake) P.reviewMistake(profile, task.fen, success, Date.now()); else P.ratePuzzle(profile, task.elo, success);
  save();
}
async function puzzleMove(from, to) {
  const task = session.task, move = await chooseMove(task.state, from, to);
  if (!move || session?.task !== task) return;
  const uci = uciOf(move), next = applyMove(task.state, move), mates = inCheck(next) && !legalMoves(next).length;
  if (!mates && !(task.mistake ? task.mistake.good.includes(uci) : uci === task.moves[task.step])) { settle(task, false); task.status = 'wrong'; return paintPuzzle(); }
  task.state = next; task.last = uci; task.step++;
  if (mates || task.step >= task.moves.length) { settle(task, true); task.status = 'solved'; return paintPuzzle(); }
  task.status = 'more'; task.ready = false; paintPuzzle(); await wait(450);
  if (session?.task === task) { const reply = task.moves[task.step++]; advance(task, reply); }
}
async function showSolution() {
  const task = session.task; settle(task, false); const words = [];
  for (const uci of task.moves.slice(task.step)) { const move = findMove(task.state, uci); words.push(san(task.state, move, language)); task.state = applyMove(task.state, move); task.last = uci; }
  task.answer = tr('solution', { moves: words.join(' ') }); task.status = 'shown'; paintPuzzle();
}

// ---------- events ----------
const acts = {
  language() { language = language === 'fr' ? 'en' : 'fr'; localSet('chess-training-language', language); if (game) { game.message = null; game.hint = null; } render(); },
  step({ kind, skill, count }) { if (kind === 'game') go('play'); else startSession(kind, skill || null, Number(count)); },
  hint: showHint, takeback: takeBack, goon() { if (!game?.decide) return; game.decide = false; nextTurn(); },
  flip() { game.flip = !(game.flip ?? game.color === 'b'); paintGame(); },
  async resign() { const current = game, answer = await ask(`<h2>${tr('resignAsk')}</h2><div class="row"><button class="button" value="no">${tr('no')}</button><button class="button primary" value="yes">${tr('yes')}</button></div>`); if (answer === 'yes' && game === current && !game.over) { game.run++; finishGame({ reason: 'resignation', winner: game.color === 'w' ? 'b' : 'w' }); } },
  async copy() { try { await navigator.clipboard.writeText(inviteLink()); toast(tr('copied')); } catch { $('#link').select(); } },
  share() { navigator.share({ text: tr('shareText'), url: inviteLink() }).catch(() => {}); },
  leave: () => leaveRoom(), liveflip() { const { party } = live; live.flip = !(live.flip ?? party.community.players.find(player => player.id === party.you)?.color === 'b'); paintLive(); },
  rematch() { live.link.send('playAgain', undefined, live.match).catch(() => toast(tr('offline'))); }, analyse: analyseLive,
  async liveresign() { const current = live, match = live.match, answer = await ask(`<h2>${tr('resignAsk')}</h2><p class="soft">${tr('resignFriend')}</p><div class="row"><button class="button" value="no">${tr('no')}</button><button class="button primary" value="yes">${tr('yes')}</button></div>`); if (answer === 'yes' && live === current && live.match === match) live.link.send('resign', undefined, match).catch(() => toast(tr('offline'))); },
  signout: () => forgetDevice('POST', 'logout'),
  async erase() { if (await ask(`<h2>${tr('eraseAsk')}</h2><p>${tr('eraseNote')}</p><div class="row"><button class="button" value="no">${tr('no')}</button><button class="button primary" value="yes">${tr('yes')}</button></div>`) === 'yes') forgetDevice('DELETE', 'profile'); },
  new() { game = null; go('play'); }, next: () => nextPuzzle(), solution: showSolution,
  export() { const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([JSON.stringify(profile, null, 1)], { type: 'application/json' })); link.download = `chess-profile-${today()}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); },
  import() { $('#file').click(); },
};
document.addEventListener('click', event => {
  const button = event.target.closest('[data-go],[data-act]'); if (!button || button.disabled) return;
  if (button.dataset.go) go(button.dataset.go); else acts[button.dataset.act](button.dataset);
});
document.addEventListener('submit', event => {
  const kind = event.target.dataset.form; if (!kind) return; event.preventDefault(); const data = new FormData(event.target);
  if (kind === 'welcome') { profile = P.createProfile({ name: data.get('name').trim(), elo: Number(data.get('elo')) }); save(); go('home'); }
  else if (kind === 'friend') { const button = event.target.querySelector('.primary'); button.disabled = true; Online.createRoom(Number(data.get('minutes')), language).then(openRoom).catch(error => { button.disabled = false; roomTrouble(error); }); }
  else if (kind === 'join') { if (!profile) { profile = P.createProfile({ name: data.get('name').trim(), elo: Number(data.get('elo')) }); save(); } const id = invited; openRoom(id).catch(error => { roomTrouble(error); if (error.status) { invited = null; go('home'); } }); }
  else startGame({ bot: Number(data.get('bot')), color: data.get('color'), coach: data.has('coach') });
});
document.addEventListener('change', async event => {
  if (event.target.id !== 'file' || !event.target.files[0]) return; const file = event.target.files[0]; event.target.value = '';
  try {
    const next = P.restoreProfile(JSON.parse(await file.text()));
    if (await ask(`<h2>${tr('importAsk')}</h2><div class="row"><button class="button" value="">${tr('cancel')}</button><button class="button primary" value="yes">${tr('replace')}</button></div>`) !== 'yes') return;
    profile = next; save(); render(); toast(tr('imported'));
  } catch { toast(tr('badProfile')); }
});
try { const saved = localGet(KEY); if (saved) profile = P.restoreProfile(JSON.parse(saved)); } catch { profile = null; }
try { planDone = JSON.parse(localGet('chess-training-plan')) || {}; } catch { planDone = {}; }
if (profile) restoreGame();
function readInvitation() {
  const id = new URLSearchParams(location.hash.slice(1)).get('join'); if (!Online.isRoom(id)) return false;
  history.replaceState(null, '', location.pathname + location.search); if (live?.room === id) return false; invited = id; return true;
}
addEventListener('hashchange', () => { if (readInvitation()) render(); });
const signin = new URLSearchParams(location.hash.slice(1)).get('signin');
if (signin) { history.replaceState(null, '', location.pathname); if (signin !== 'done') toast(tr(signin === 'cancelled' ? 'signInCancelled' : 'signInFailed')); }
readInvitation(); render(); if (game) nextTurn(); openAccount();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sync(); });
// Back in a room after a reload, or when the sender opens their own link.
const lastRoom = localGet(ROOM_KEY), back = invited && roomToken(invited) ? invited : !invited && Online.isRoom(lastRoom) && profile ? lastRoom : null;
if (back && profile) openRoom(back).catch(error => { if (error.status === 404 || error.status === 401) { localSet(ROOM_KEY, null); localSet('chess-room-' + back, null); } if (invited) { invited = null; render(); roomTrouble(error); } });
