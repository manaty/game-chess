// Helpers on top of the duel's rules engine: FEN, UCI, notation and game end.
import { parseFen, legalMoves, applyMove, attacked } from '../server/chess.js';
export { parseFen, legalMoves, applyMove };

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const squareName = index => 'abcdefgh'[index & 7] + (8 - (index >> 3));
export const squareIndex = name => (8 - Number(name[1])) * 8 + (name.charCodeAt(0) - 97);
export const colorOf = piece => (piece === piece.toUpperCase() ? 'w' : 'b');
export const uciOf = move => squareName(move.from) + squareName(move.to) + (move.promotion || '');
export const findMove = (state, uci) => legalMoves(state).find(move => uciOf(move) === uci) || null;

export function toFen(state) {
  let placement = '';
  for (let row = 0; row < 8; row++) {
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const piece = state.board[row * 8 + file];
      if (!piece) { empty++; continue; }
      placement += (empty || '') + piece; empty = 0;
    }
    placement += (empty || '') + (row < 7 ? '/' : '');
  }
  const rights = ['K', 'Q', 'k', 'q'].filter(key => state.castling[key]).join('') || '-';
  return [placement, state.turn, rights, state.ep >= 0 ? squareName(state.ep) : '-', state.halfmove, state.fullmove].join(' ');
}

export function inCheck(state) {
  return attacked(state.board, state.board.indexOf(state.turn === 'w' ? 'K' : 'k'), state.turn !== 'w');
}

// Two positions repeat when placement, turn, rights and a usable en passant agree.
export function repetitionKey(state) {
  const parts = toFen(state).split(' ');
  if (state.ep >= 0 && !legalMoves(state).some(move => move.epCapture)) parts[3] = '-';
  return parts.slice(0, 4).join(' ');
}

/** Bare kings, one minor piece, or only bishops on squares of one colour. */
function insufficientMaterial(board) {
  const rest = board.flatMap((piece, index) => (piece && piece.toUpperCase() !== 'K' ? [{ kind: piece.toUpperCase(), shade: ((index >> 3) + (index & 7)) & 1 }] : []));
  if (rest.length <= 1) return rest.every(({ kind }) => kind === 'B' || kind === 'N');
  return rest.every(({ kind, shade }) => kind === 'B' && shade === rest[0].shade);
}

/** null while the game goes on, otherwise { reason, winner: 'w' | 'b' | null }. */
export function outcome(state, keys = []) {
  if (!legalMoves(state).length)
    return inCheck(state) ? { reason: 'checkmate', winner: state.turn === 'w' ? 'b' : 'w' } : { reason: 'stalemate', winner: null };
  if (state.halfmove >= 100) return { reason: 'fiftyMoves', winner: null };
  const key = repetitionKey(state);
  if (keys.filter(other => other === key).length >= 3) return { reason: 'repetition', winner: null };
  return insufficientMaterial(state.board) ? { reason: 'material', winner: null } : null;
}

const LETTERS = { fr: { K: 'R', Q: 'D', R: 'T', B: 'F', N: 'C' }, en: { K: 'K', Q: 'Q', R: 'R', B: 'B', N: 'N' } };
export function san(state, move, language = 'en') {
  const letters = LETTERS[language] || LETTERS.en, kind = move.piece.toUpperCase();
  const takes = move.capture || move.epCapture, to = squareName(move.to), from = squareName(move.from);
  let text;
  if (move.castle) text = move.castle === 'K' ? 'O-O' : 'O-O-O';
  else if (kind === 'P') text = (takes ? from[0] + 'x' : '') + to + (move.promotion ? '=' + letters[move.promotion.toUpperCase()] : '');
  else {
    const rivals = legalMoves(state).filter(other => other.to === move.to && other.piece === move.piece && other.from !== move.from);
    let origin = '';
    if (rivals.length) {
      if (rivals.every(other => (other.from & 7) !== (move.from & 7))) origin = from[0];
      else if (rivals.every(other => other.from >> 3 !== move.from >> 3)) origin = from[1];
      else origin = from;
    }
    text = letters[kind] + origin + (takes ? 'x' : '') + to;
  }
  const next = applyMove(state, move);
  return inCheck(next) ? text + (legalMoves(next).length ? '+' : '#') : text;
}
