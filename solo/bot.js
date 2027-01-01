// A sparring partner for a target level. Under Stockfish's own floor (1320) the
// app weakens it: short search, then a draw among candidate moves where costly
// moves get rarer as the level rises. Levels are approximate, not calibrated.
import { scoreOf } from './analysis.js';

export const LEVELS = [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200];
export const nearestLevel = elo => LEVELS.reduce((best, level) => (Math.abs(level - elo) < Math.abs(best - elo) ? level : best));

export function searchFor(elo) {
  if (elo >= 1400) return { depth: 12, multipv: 1, elo };
  return { depth: elo < 700 ? 2 : elo < 1000 ? 4 : 6, multipv: 10 };
}

export function pickMove(lines, elo, random = Math.random) {
  if (elo >= 1400 || lines.length === 1) return lines[0].uci;
  const spread = 320 * Math.exp(-(elo - 400) / 480), best = scoreOf(lines[0]);
  const capped = score => Math.max(-1500, Math.min(1500, score));
  const weights = lines.map(line => Math.exp(-(capped(best) - capped(scoreOf(line))) / spread));
  let ticket = random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < lines.length; i++) if ((ticket -= weights[i]) <= 0) return lines[i].uci;
  return lines[0].uci;
}
