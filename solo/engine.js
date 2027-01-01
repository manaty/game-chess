// Stockfish in a Web Worker. One question at a time; the rest wait in line.
export function parseInfo(text) {
  const match = /^info .*?\bmultipv (\d+) .*?\bscore (cp|mate) (-?\d+)(?! (?:lower|upper)bound).* pv (.+)$/.exec(text);
  if (!match) return null;
  const pv = match[4].trim().split(' '), value = Number(match[3]);
  return { rank: Number(match[1]), uci: pv[0], pv, cp: match[2] === 'cp' ? value : null, mate: match[2] === 'mate' ? value : null };
}
export function createEngine(url) {
  const worker = new Worker(url), listeners = new Set();
  let queue, failed = null, fail;
  const broken = new Promise((_, reject) => { fail = reject; });
  broken.catch(() => {});
  worker.onmessage = event => { for (const text of String(event.data).split('\n')) for (const listener of [...listeners]) listener(text); };
  worker.onerror = event => { failed = Error('engineFailed'); event.preventDefault?.(); fail(failed); };
  const until = (test, commands) => Promise.race([broken, new Promise(resolve => {
    const listener = text => { if (test(text)) { listeners.delete(listener); resolve(text); } };
    listeners.add(listener); commands.forEach(command => worker.postMessage(command));
  })]);
  queue = until(text => text === 'uciok', ['uci']);
  queue.catch(() => {});
  async function run(fen, { depth = 12, multipv = 1, elo = 0 }) {
    const lines = new Map();
    const collect = text => { const line = parseInfo(text); if (line) lines.set(line.rank, line); };
    await until(text => text === 'readyok', [
      'setoption name MultiPV value ' + multipv,
      'setoption name UCI_LimitStrength value ' + (elo ? 'true' : 'false'),
      ...(elo ? ['setoption name UCI_Elo value ' + Math.max(1320, Math.min(3190, elo))] : []), 'isready']);
    listeners.add(collect);
    const done = await until(text => text.startsWith('bestmove'), ['position fen ' + fen, 'go depth ' + depth + ' movetime 2500']).finally(() => listeners.delete(collect));
    const sorted = [...lines.values()].sort((a, b) => a.rank - b.rank), best = done.split(' ')[1];
    // With limited strength the move to play is `bestmove`, not the top line.
    if (elo && sorted[0]) return [{ ...sorted[0], uci: best }];
    return sorted;
  }
  return { analyse(fen, options = {}) { const result = queue.then(() => run(fen, options)); queue = result.catch(() => { if (failed) throw failed; }); queue.catch(() => {}); return result; } };
}
