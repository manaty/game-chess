// Turns engine scores into a judgement, and a mistake into something a player can act on.
// Everything named here is checked on the board; the engine supplies scores and moves only.
import { pseudoMoves } from '../server/chess.js';
import { legalMoves, applyMove, colorOf, findMove, squareName } from './position.js';

const VALUE = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
const valueOf = piece => VALUE[piece.toUpperCase()];

/** One number from a UCI score, seen by the side to move. Nearer mates score higher. */
export const scoreOf = line => (line.mate != null ? (line.mate > 0 ? 10000 - line.mate : -10000 - line.mate) : line.cp);
/** Winning chances in percent (the curve Lichess publishes). */
export const winChance = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1);

/** Both scores are from the mover's side. */
export function classify(bestScore, playedScore, isBest = false) {
  const loss = isBest ? 0 : Math.max(0, winChance(bestScore) - winChance(playedScore));
  const grade = isBest || loss < 0.5 ? 'best' : loss < 2 ? 'excellent' : loss < 5 ? 'good' : loss < 10 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
  return { grade, loss, accuracy: Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669)) };
}

/** Material won by a capture once every sensible recapture on that square is played. */
export function exchange(state, move) {
  const taken = move.capture ? valueOf(move.capture) : move.epCapture ? 1 : 0;
  const gain = taken + (move.promotion ? VALUE[move.promotion.toUpperCase()] - 1 : 0);
  const next = applyMove(state, move);
  const back = legalMoves(next).filter(reply => reply.to === move.to).sort((a, b) => valueOf(a.piece) - valueOf(b.piece))[0];
  return back ? gain - Math.max(0, exchange(next, back)) : gain;
}

/** Most material the side to move can win by one capture. */
const bestCapture = state => Math.max(0, ...legalMoves(state).filter(move => move.capture).map(move => exchange(state, move)));
/** A strong move that offers a piece: at least two pawns' worth more than it takes, and not already lost before. */
export function isBrilliant(state, move, bestScore, playedScore) {
  if (winChance(bestScore) - winChance(playedScore) >= 2 || winChance(playedScore) < 50 || winChance(bestScore) > 95 && bestScore < 9000) return false;
  const taken = move.capture ? valueOf(move.capture) : move.epCapture ? 1 : 0, offered = bestCapture(applyMove(state, move)) - taken;
  return offered >= 2 && legalMoves(state).length > 1 && offered > bestCapture({ ...state, turn: state.turn === 'w' ? 'b' : 'w', ep: -1 });
}

/** Squares of the pieces a move really forks: two or more worth taking, by a piece that can't just be taken. */
export function forkTargets(state, move) {
  const next = applyMove(state, move), attacker = next.board[move.to];
  if (legalMoves(next).some(reply => reply.to === move.to && exchange(next, reply) > 0)) return [];
  const hits = pseudoMoves({ ...next, turn: state.turn, ep: -1 }).filter(hit => hit.from === move.to && hit.capture);
  const targets = hits.filter(hit => {
    if (hit.capture.toUpperCase() === 'K') return true;
    if (valueOf(hit.capture) < 3) return false;
    if (valueOf(hit.capture) > valueOf(attacker)) return true;
    const after = applyMove({ ...next, turn: state.turn }, hit);
    return !pseudoMoves(after).some(reply => reply.to === hit.to);
  });
  const squares = [...new Set(targets.map(hit => hit.to))];
  return squares.length >= 2 ? squares : [];
}

/** The tactic a good move carries, or null. `mate` is the engine's distance for the mover. */
export function tacticOf(state, move, mate = null) {
  if (mate > 0 && mate <= 3) return { kind: 'mate', skill: 'mate', n: mate };
  if ((move.capture || move.epCapture) && exchange(state, move) >= 2)
    return { kind: 'capture', skill: 'hanging', piece: (move.capture || 'p').toLowerCase(), square: squareName(move.to) };
  const targets = forkTargets(state, move);
  if (targets.length) return { kind: 'fork', skill: 'fork', piece: move.piece.toLowerCase(), square: squareName(move.to), targets: targets.map(squareName) };
  return null;
}

/**
 * Why a move was wrong. `best` and `reply` are engine lines ({uci, mate}): the best
 * move before, and the opponent's best answer after.
 */
export function diagnose(before, move, best, reply) {
  const after = applyMove(before, move), bestMove = findMove(before, best.uci);
  const missed = bestMove && tacticOf(before, bestMove, best.mate);
  if (missed?.kind === 'mate') return { kind: 'missedMate', skill: 'mate', n: missed.n };
  const answer = reply && findMove(after, reply.uci);
  const suffered = answer && tacticOf(after, answer, reply.mate);
  if (suffered?.kind === 'mate') return { kind: 'allowedMate', skill: 'mate', n: suffered.n };
  if (suffered?.kind === 'capture') return { ...suffered, kind: 'hanging' };
  if (suffered?.kind === 'fork') return { ...suffered, kind: 'allowedFork' };
  if (missed?.kind === 'capture') return { ...missed, kind: 'missedCapture' };
  if (missed?.kind === 'fork') return { ...missed, kind: 'missedFork' };
  if (bestMove?.castle) return { kind: 'castle', skill: null };
  return { kind: 'quiet', skill: null };
}

/** What one finished game says about how somebody plays. `moves` are the player's own. */
export function styleOf(moves) {
  const count = test => moves.filter(test).length, castleAt = moves.findIndex(move => move.castle);
  return {
    moves: moves.length,
    forcing: count(move => move.capture || move.check),
    castled: castleAt >= 0 && castleAt < 15,
    earlyQueen: moves.slice(0, 5).some(move => move.piece === 'q'),
    seconds: moves.reduce((sum, move) => sum + Math.min(120, move.seconds || 0), 0),
  };
}
export { colorOf };
