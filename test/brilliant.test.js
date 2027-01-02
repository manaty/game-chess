import test from 'node:test';
import assert from 'node:assert/strict';
import { isBrilliant } from '../solo/analysis.js';
import { parseFen, findMove, legalMoves } from '../solo/position.js';
const check = (fen, uci, best, played) => { const state = parseFen(fen), move = findMove(state, uci); assert.ok(move, uci); return isBrilliant(state, move, best, played); };
// Legal's trap: the knight leaves the queen to the bishop, and mates if it is taken.
const LEGAL = 'rn1qkbnr/ppp2p1p/3p2p1/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 0 5';
test('a strong move that offers the queen is brilliant', () => assert.equal(check(LEGAL, 'f3e5', 250, 250), true));
test('the same offer is not brilliant when it loses', () => assert.equal(check(LEGAL, 'f3e5', 250, -600), false));
test('a quiet strong move is not brilliant', () => assert.equal(check(LEGAL, 'd2d3', 60, 60), false));
test('an equal exchange is not brilliant', () => assert.equal(check('4k3/2p5/3n4/8/4N3/8/8/4K3 w - - 0 1', 'e4d6', 80, 80), false));
test('a piece that was already lost is not an offer', () => assert.equal(check('4k3/8/8/3p4/4N3/8/6P1/4K3 w - - 0 1', 'g2g3', 20, 20), false));
test('nothing is brilliant once the game is won', () => assert.equal(check(LEGAL, 'f3e5', 950, 950), false));
