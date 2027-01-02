// The board: 64 real buttons (mouse, touch, keyboard, screen reader) under sliding pieces.
import { drawPiece } from '../public/pieces.js';
import { squareName } from './position.js';
import { moveSound } from './sound.js';

const images = new Map();
export function pieceImage(piece) {
  if (!images.has(piece)) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 160;
    drawPiece(canvas.getContext('2d'), piece, 6, 2, 148); images.set(piece, canvas.toDataURL());
  }
  return images.get(piece);
}
export function createBoard(root, { onMove, label, sound }) {
  root.className = 'board'; root.innerHTML = '<div class="squares"></div><div class="pieces"></div><svg class="arrows" viewBox="0 0 8 8" aria-hidden="true"></svg><span class="badge" aria-hidden="true" hidden></span>';
  const squares = root.children[0], layer = root.children[1], arrows = root.children[2], badge = root.children[3];
  let view = { board: Array(64).fill(''), legal: [], flip: false }, pieces = new Map(), selected = null, drag = null, skipClick = false, drawn = false;
  const buttons = Array.from({ length: 64 }, (_, slot) => { const button = document.createElement('button'); button.type = 'button'; button.dataset.slot = slot; squares.append(button); return button; });
  const slotOf = index => (view.flip ? 63 - index : index);
  const place = (element, index) => { const slot = slotOf(index); element.style.transform = `translate(${(slot & 7) * 100}%,${(slot >> 3) * 100}%)`; };
  const targetsFrom = index => view.legal.filter(move => move.from === index).map(move => move.to);

  function paint() {
    const targets = new Set(selected == null ? [] : targetsFrom(selected));
    buttons.forEach((button, slot) => {
      const index = view.flip ? 63 - slot : slot, name = squareName(index);
      button.className = [(slot + (slot >> 3)) % 2 ? 'dark' : 'light', view.last?.includes(index) && 'last', index === selected && 'selected', index === view.check && 'check',
        index === view.hint && 'hint', targets.has(index) && (view.board[index] ? 'take' : 'target')].filter(Boolean).join(' ');
      button.setAttribute('aria-label', label(name, view.board[index]));
      button.dataset.file = slot > 55 ? name[0] : ''; button.dataset.rank = slot % 8 === 0 ? name[1] : '';
      button.tabIndex = view.board[index] || targets.has(index) ? 0 : -1;
    });
    badge.hidden = !view.badge;
    if (view.badge) {
      const slot = slotOf(view.badge.index);
      badge.className = 'badge g-' + view.badge.grade; badge.textContent = view.badge.text;
      badge.style.left = Math.min(94, (slot & 7) * 12.5 + 8.5) + '%'; badge.style.top = Math.max(0, (slot >> 3) * 12.5 - 2) + '%';
    }
    arrows.innerHTML = (view.arrows || []).map(([from, to]) => {
      const [x1, y1, x2, y2] = [from, to].flatMap(index => { const slot = slotOf(index); return [(slot & 7) + 0.5, (slot >> 3) + 0.5]; });
      const length = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / length, uy = (y2 - y1) / length, bx = x2 - ux * 0.38, by = y2 - uy * 0.38;
      return `<path d="M${x1} ${y1}L${bx} ${by}" stroke-width=".16"/><path class="head" d="M${x2} ${y2}L${bx - uy * 0.22} ${by + ux * 0.22}L${bx + uy * 0.22} ${by - ux * 0.22}Z"/>`;
    }).join('');
  }
  function syncPieces(flipped) {
    const next = new Map(), loose = new Map(pieces);
    view.board.forEach((piece, index) => { const old = pieces.get(index); if (piece && old?.dataset.piece === piece) { next.set(index, old); loose.delete(index); } });
    view.board.forEach((piece, index) => {
      if (!piece || next.has(index)) return;
      let element = null;
      for (const [from, candidate] of loose) if (candidate.dataset.piece === piece) { element = candidate; loose.delete(from); break; }
      if (!element) { element = document.createElement('div'); element.className = 'piece'; element.dataset.piece = piece; element.style.backgroundImage = `url(${pieceImage(piece)})`; layer.append(element); }
      next.set(index, element);
    });
    loose.forEach(element => element.remove()); pieces = next;
    layer.classList.toggle('instant', flipped); pieces.forEach(element => element.classList.remove('dragging'));
    pieces.forEach((element, index) => place(element, index));
  }
  function attempt(to) { const from = selected; selected = null; if (from != null && targetsFrom(from).includes(to)) { onMove(from, to); return true; } return false; }
  function press(index) {
    if (attempt(index)) return paint();
    selected = targetsFrom(index).length ? index : null; paint();
  }
  const indexAt = event => {
    const box = root.getBoundingClientRect(), x = Math.floor((event.clientX - box.left) / box.width * 8), y = Math.floor((event.clientY - box.top) / box.height * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null; const slot = y * 8 + x; return view.flip ? 63 - slot : slot;
  };
  squares.addEventListener('click', event => {
    if (skipClick) { skipClick = false; return; }
    const button = event.target.closest('button'); if (!button) return;
    const slot = Number(button.dataset.slot), index = view.flip ? 63 - slot : slot;
    if (index === selected) { selected = null; paint(); } else press(index);
  });
  squares.addEventListener('pointerdown', event => {
    skipClick = false; const index = indexAt(event);
    if (event.button || index == null || !targetsFrom(index).length) return;
    drag = { index, x: event.clientX, y: event.clientY, moved: false, element: pieces.get(index) };
  });
  addEventListener('pointermove', event => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    if (!drag.moved) { drag.moved = true; selected = drag.index; paint(); drag.element.classList.add('dragging'); }
    const box = root.getBoundingClientRect(), cell = box.width / 8;
    drag.element.style.transform = `translate(${event.clientX - box.left - cell / 2}px,${event.clientY - box.top - cell / 2}px)`;
  });
  const drop = event => {
    if (!drag) return; const { moved, element, index } = drag; drag = null;
    if (!moved) return;
    skipClick = true; setTimeout(() => { skipClick = false; }, 50);
    element.classList.remove('dragging'); place(element, index);
    const to = event.type === 'pointerup' ? indexAt(event) : null;
    if (to != null && to !== index) attempt(to); selected = null; paint();
  };
  addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
  return {
    set(next) {
      const flipped = Boolean(next.flip) !== Boolean(view.flip);
      if (drawn) sound?.(moveSound(view.board, next.board, next.check != null)); drawn = true;
      view = { legal: [], ...next }; if (selected != null && !targetsFrom(selected).length) selected = null; drag = null; syncPieces(flipped); paint();
    },
  };
}
