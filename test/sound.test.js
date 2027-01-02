import test from 'node:test';
import assert from 'node:assert/strict';
import { moveSound, tuneOf, cleanChoice, CHOICES } from '../solo/sound.js';
import { parseFen, applyMove, findMove, START_FEN } from '../solo/position.js';
const play = (fen, uci) => { const state = parseFen(fen); return [state.board, applyMove(state, findMove(state, uci)).board]; };
test('each kind of move has its sound', () => {
  assert.equal(moveSound(...play(START_FEN, 'e2e4')), 'move');
  assert.equal(moveSound(...play('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', 'e4d5')), 'capture');
  assert.equal(moveSound(...play('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6')), 'capture', 'en passant');
  assert.equal(moveSound(...play('4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'e1g1')), 'move', 'castling');
  assert.equal(moveSound(...play('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 'a1a8'), true), 'check');
});
test('a repaint or a new game is silent', () => {
  const start = parseFen(START_FEN).board;
  assert.equal(moveSound(start, start), null);
  assert.equal(moveSound(parseFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1').board, start), null);
});
test('a saved choice is checked, and every choice has its notes', () => {
  assert.deepEqual(cleanChoice({ moves: 'arcade', brilliant: 'nope' }), { moves: 'arcade', brilliant: 'sparkle', blunder: 'trombone' });
  for (const [key, list] of Object.entries(CHOICES)) for (const name of list) {
    const notes = tuneOf(key === 'moves' ? 'check' : key, { ...cleanChoice(null), [key]: name });
    assert.equal(notes.length > 0, name !== 'none', name); assert.ok(notes.every(note => note.pitch > 0 && note.to > 0 && note.length > 0), name);
  }
});
