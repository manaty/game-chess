// A game with a friend, through the room host that already runs the duel.
// The host owns the rules, the clocks and the seats; this file only speaks its protocol.
const ROOM = /^[a-z0-9]{12}$/;
export const isRoom = id => typeof id === 'string' && ROOM.test(id);

async function call(path, body) {
  const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(Error(value.error || 'offline'), { status: response.status });
  return value;
}
/** False when the site is served by a plain web server, without rooms. */
export const available = () => call('/api/games').then(games => games.some(game => game.id === 'chess'), () => false);
export const createRoom = (minutes, language) => call('/api/rooms', { game: 'chess', language, options: { minutes }, autoStartWhenFull: true }).then(room => room.id);
export const joinRoom = (id, profile, token) => call(`/api/rooms/${id}/join`, { profile, ...(token ? { token } : {}) });

/** Stays connected until close(). onEnd: 'expired', 'elsewhere' or 'refused'. */
export function connect({ room, token, language, onState, onLink, onEnd }) {
  let socket, stopped = false, tries = 0, timer = 0, sequence = 0;
  const waiting = new Map();
  const drop = code => { for (const { reject } of waiting.values()) reject(Error(code)); waiting.clear(); };
  function open() {
    const current = socket = new WebSocket(location.origin.replace(/^http/, 'ws') + '/socket');
    current.onopen = () => current.send(JSON.stringify({ type: 'hello', room, role: 'controller', token, language }));
    current.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.type === 'welcome') { tries = 0; onLink(true); }
      else if (message.type === 'state') { current.send(JSON.stringify({ type: 'ack', sequence: message.sequence })); onState(message.state.party); }
      else if (message.type === 'ack') { waiting.get(message.id)?.resolve(); waiting.delete(message.id); }
      else if (message.type === 'error' && waiting.has(message.id)) { waiting.get(message.id).reject(Error(message.code)); waiting.delete(message.id); }
    };
    current.onclose = event => {
      if (stopped || current !== socket) return;
      onLink(false); drop('offline');
      const end = { 4001: 'refused', 4003: 'elsewhere', 4004: 'expired' }[event.code];
      if (end) { stopped = true; return onEnd(end); }
      timer = setTimeout(open, Math.min(8000, 500 * 2 ** tries++));
    };
  }
  const wake = () => { if (!stopped && document.visibilityState === 'visible' && socket.readyState === WebSocket.CLOSED) { clearTimeout(timer); tries = 0; open(); } };
  document.addEventListener('visibilitychange', wake); open();
  return {
    send(action, value, matchId) {
      if (socket.readyState !== WebSocket.OPEN) return Promise.reject(Error('offline'));
      const id = `${Date.now()}-${++sequence}`;
      return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); socket.send(JSON.stringify({ type: 'command', id, matchId, action, value })); });
    },
    close() { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); drop('closed'); socket.close(); },
  };
}

/** The host sends the last 100 plies. Grow our own list so a long game can be reviewed. */
export function mergeHistory(known, recent, limit = 100) {
  if (recent.length < limit) return [...recent];
  for (let size = Math.min(limit, known.length); size > 0; size--)
    if (known.slice(-size).every((uci, i) => uci === recent[i])) return [...known, ...recent.slice(size)];
  return [...recent];
}
