import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFen, toFen, findMove, applyMove, san, outcome, repetitionKey, START_FEN, inCheck, legalMoves } from '../solo/position.js';
import { classify, diagnose, exchange, forkTargets, scoreOf, styleOf } from '../solo/analysis.js';
import { pickMove, searchFor, nearestLevel } from '../solo/bot.js';
import { mergeHistory } from '../solo/online.js';
import * as P from '../solo/profile.js';

const play = (fen, ...moves) => moves.reduce((state, uci) => { const move = findMove(state, uci); assert.ok(move, uci); return applyMove(state, move); }, parseFen(fen));
const say = (fen, uci, language) => { const state = parseFen(fen); return san(state, findMove(state, uci), language); };
const rows = JSON.parse(await readFile(new URL('../solo/data/puzzles.json', import.meta.url), 'utf8'));

test('FEN survives a round trip, with en passant and lost castling rights', () => {
  assert.equal(toFen(parseFen(START_FEN)), START_FEN);
  assert.equal(toFen(play(START_FEN, 'e2e4')), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
  assert.equal(toFen(play(START_FEN, 'e2e4', 'e7e5', 'e1e2')).split(' ')[2], 'kq');
});
test('notation: French letters, disambiguation, castling, promotion, mate', () => {
  assert.equal(say(START_FEN, 'g1f3', 'fr'), 'Cf3'); assert.equal(say(START_FEN, 'g1f3'), 'Nf3');
  assert.equal(say('4k3/8/8/8/8/8/4K3/R6R w - - 0 1', 'a1d1'), 'Rad1');
  assert.equal(say('R7/7k/8/8/8/8/4K3/R7 w - - 0 1', 'a1a4'), 'R1a4');
  assert.equal(say('4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'e1g1'), 'O-O');
  assert.equal(say('7k/P7/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q', 'fr'), 'a8=D+');
  assert.equal(say('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', 'a1a8', 'fr'), 'Ta8#');
});
test('outcome: mate, stalemate, repetition, bare kings', () => {
  assert.deepEqual(outcome(play(START_FEN, 'f2f3', 'e7e5', 'g2g4', 'd8h4')), { reason: 'checkmate', winner: 'b' });
  assert.equal(outcome(parseFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).reason, 'stalemate');
  assert.equal(outcome(parseFen('7k/8/6K1/8/8/8/8/8 b - - 0 1')).reason, 'material');
  for (const [fen, drawn] of [['7k/8/6K1/8/8/8/8/5N2', true], ['7k/8/6K1/8/8/8/8/5R2', false], ['7k/8/6K1/8/8/8/8/4N1N1', false], ['5b1k/8/6K1/8/8/8/8/2B5', true], ['4b2k/8/6K1/8/8/8/8/2B5', false]])
    assert.equal(outcome(parseFen(fen + ' b - - 0 1'))?.reason === 'material', drawn, fen);
  const start = parseFen(START_FEN), key = repetitionKey(start);
  assert.equal(outcome(start, [key, key]), null); assert.equal(outcome(start, [key, key, key]).reason, 'repetition');
});
test('exchange counts recaptures', () => {
  const free = parseFen('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1'), guarded = parseFen('4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1');
  assert.equal(exchange(free, findMove(free, 'd1d5')), 3); assert.equal(exchange(guarded, findMove(guarded, 'd1d5')), -2);
});
test('a fork needs two real targets and a safe attacker', () => {
  const fork = parseFen('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1'), loses = parseFen('r2qk3/8/8/1N6/8/8/8/4K3 w - - 0 1');
  assert.equal(forkTargets(fork, findMove(fork, 'b5c7')).length, 2);
  assert.equal(forkTargets(loses, findMove(loses, 'b5c7')).length, 0);
});
test('diagnosis names what the board shows', () => {
  const hang = parseFen('3rk3/8/8/8/8/5N2/8/4K3 w - - 0 1');
  assert.deepEqual(diagnose(hang, findMove(hang, 'f3d4'), { uci: 'e1e2', mate: null }, { uci: 'd8d4', mate: null }),
    { kind: 'hanging', skill: 'hanging', piece: 'n', square: 'd4' });
  const mate = parseFen('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1');
  assert.deepEqual(diagnose(mate, findMove(mate, 'a1a2'), { uci: 'a1a8', mate: 1 }, { uci: 'g8f8', mate: null }), { kind: 'missedMate', skill: 'mate', n: 1 });
  const quiet = parseFen(START_FEN);
  assert.equal(diagnose(quiet, findMove(quiet, 'a2a3'), { uci: 'e2e4', mate: null }, { uci: 'e7e5', mate: null }).kind, 'quiet');
});
test('grades follow lost winning chances, not raw centipawns', () => {
  assert.equal(classify(30, 30, true).grade, 'best'); assert.equal(classify(30, -300).grade, 'blunder');
  assert.ok(['best', 'excellent'].includes(classify(1500, 1000).grade), 'still completely winning');
  assert.ok(scoreOf({ mate: 1 }) > scoreOf({ mate: 3 }) && scoreOf({ mate: -3 }) > scoreOf({ mate: -1 }));
});
test('the robot errs more at low levels and is exact at high ones', () => {
  const lines = [{ uci: 'e2e4', cp: 50 }, { uci: 'a2a3', cp: 0 }, { uci: 'g2g4', cp: -250 }];
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const blunders = elo => Array.from({ length: 2000 }, () => pickMove(lines, elo, random)).filter(uci => uci === 'g2g4').length;
  const [low, mid, high] = [400, 800, 1200].map(blunders);
  assert.ok(low > mid && mid > high, [low, mid, high].join()); assert.equal(pickMove(lines, 1600), 'e2e4');
  assert.equal(searchFor(1600).elo, 1600); assert.equal(nearestLevel(690), 600);
});
test('profile: ratings move the right way and recent play counts more', () => {
  const profile = P.createProfile({ elo: 800 });
  assert.ok(P.rateGame(profile, 800, 1) > 0); assert.ok(P.ratePuzzle(profile, 800, false) < 0);
  for (let i = 0; i < 10; i++) P.noteSkill(profile, 'fork', false);
  assert.equal(P.weakest(profile)[0], 'fork'); assert.equal(P.dailyPlan(profile, 0)[0].skill, 'fork');
  for (let i = 0; i < 25; i++) P.noteSkill(profile, 'fork', true);
  assert.notEqual(P.weakest(profile)[0], 'fork');
});
test('own mistakes return later each time, then retire', () => {
  const profile = P.createProfile(), day = 86400000, mistake = { fen: START_FEN, good: ['e2e4'], played: 'a2a3', skill: null, kind: 'quiet' };
  P.addMistake(profile, mistake, 0); P.addMistake(profile, mistake, 0);
  assert.equal(P.dueMistakes(profile, 0).length, 1);
  P.reviewMistake(profile, START_FEN, true, 0); assert.equal(profile.mistakes[0].due, day);
  P.reviewMistake(profile, START_FEN, true, day); assert.equal(profile.mistakes[0].due, 4 * day);
  P.reviewMistake(profile, START_FEN, false, 4 * day); assert.equal(profile.mistakes[0].due, 5 * day);
  for (let i = 0; i < 6; i++) P.reviewMistake(profile, START_FEN, true, 0);
  assert.equal(profile.mistakes.length, 0);
});
test('a profile file round-trips and a damaged one is cleaned or refused', () => {
  const profile = P.createProfile({ name: 'A', elo: 900 });
  P.addMistake(profile, { fen: START_FEN, good: ['e2e4'], played: 'a2a3', skill: 'fork', kind: 'quiet' }, 5);
  P.addGame(profile, { at: 1, color: 'w', bot: 800, score: 1, change: 10, accuracy: 80, moves: ['e2e4'], style: styleOf([{ piece: 'p', seconds: 3 }]) });
  assert.deepEqual(P.restoreProfile(JSON.parse(JSON.stringify(profile))), profile);
  assert.throws(() => P.restoreProfile({ version: 9 })); assert.throws(() => P.restoreProfile(null));
  const cleaned = P.restoreProfile({ version: 1, elo: 'x', mistakes: [{ fen: '<img>' }, null], games: [{ moves: 3 }], skills: { fork: { ok: -4 } } });
  assert.equal(cleaned.elo, 600); assert.equal(cleaned.mistakes.length + cleaned.games.length, 0);
});
test('every bundled puzzle is legal, and mate puzzles end in mate', () => {
  assert.ok(rows.length > 1500);
  for (const [id, fen, moves, , skill] of rows) {
    assert.ok(P.SKILLS.includes(skill), id);
    let state = parseFen(fen);
    for (const uci of moves.split(' ')) { const move = findMove(state, uci); assert.ok(move, id + ' ' + uci); state = applyMove(state, move); }
    if (skill === 'mate') assert.ok(inCheck(state) && !legalMoves(state).length, id + ' is not mate');
  }
});
test('puzzles match the level and avoid repeats', () => {
  const puzzles = rows.map(([id, fen, moves, elo, skill]) => ({ id, fen, moves, elo, skill })), profile = P.createProfile({ elo: 1000 });
  const first = P.pickPuzzle(puzzles, profile, 'fork', () => 0);
  assert.ok(first.skill === 'fork' && Math.abs(first.elo - 950) < 100);
  P.markSeen(profile, first.id); assert.notEqual(P.pickPuzzle(puzzles, profile, 'fork', () => 0).id, first.id);
});
test('a long online game keeps its full move list although the host sends the last 100', () => {
  const all = Array.from({ length: 260 }, (_, i) => 'm' + i); let known = [];
  for (let n = 0; n <= all.length; n += n % 7 === 0 ? 1 : 2) known = mergeHistory(known, all.slice(Math.max(0, n - 100), n));
  assert.deepEqual(known, all.slice(0, known.length)); assert.ok(known.length >= 259);
});
test('a friend match is rated once', () => {
  const profile = P.createProfile({ elo: 800 }); assert.equal(P.rateMatch(profile, 'a', 16), true); assert.equal(P.rateMatch(profile, 'a', 16), false); assert.equal(profile.elo, 816);
});
test('two devices merge the same way in both orders, and a mastered mistake stays gone', () => {
  const fen = n => `8/8/8/8/8/8/8/K6k w - - 0 ${n}`, mistake = n => ({ fen: fen(n), good: ['a1a2'], played: 'a1b1', skill: null, kind: 'x', step: 0, due: 0 });
  const a = { ...P.createProfile({ elo: 900 }), updated: 1, mistakes: [mistake(1), mistake(2)], games: [{ at: 1 }], days: ['2026-01-02'] };
  const b = { ...P.createProfile({ elo: 700 }), updated: 2, mistakes: [mistake(3)], learned: [fen(1)], games: [{ at: 1 }, { at: 2 }], days: ['2026-01-01'] };
  const merged = P.mergeProfiles(a, b); assert.deepEqual(merged, P.mergeProfiles(b, a)); assert.deepEqual(merged, P.mergeProfiles(merged, a));
  assert.equal(merged.elo, 700); assert.deepEqual(merged.mistakes.map(m => m.fen), [fen(2), fen(3)]); assert.deepEqual(merged.games.map(g => g.at), [1, 2]); assert.deepEqual(merged.days, ['2026-01-01', '2026-01-02']);
});
