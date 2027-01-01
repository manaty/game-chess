// Picks a small, varied set from the Lichess puzzle database (CC0).
// Usage: node scripts/curate-puzzles.mjs lichess_db_puzzle.csv
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

// First match wins, so the most specific idea names the puzzle.
const SKILL = [['mateIn1', 'mate'], ['mateIn2', 'mate'], ['backRankMate', 'mate'], ['trappedPiece', 'trapped'], ['discoveredAttack', 'discovered'], ['skewer', 'lines'], ['pin', 'lines'], ['fork', 'fork'], ['hangingPiece', 'hanging'], ['pawnEndgame', 'endgame'], ['rookEndgame', 'endgame'], ['promotion', 'endgame']];
const PER_BAND = 40, kept = new Map();
for await (const line of createInterface({ input: createReadStream(process.argv[2]) })) {
  const [id, fen, moves, rating, deviation, popularity, plays, themes] = line.split(',');
  const elo = Number(rating);
  if (!themes || !(elo >= 400 && elo < 2200) || deviation > 90 || popularity < 90 || plays < 1000 || moves.split(' ').length > 6) continue;
  const tags = themes.split(' '), skill = SKILL.find(([tag]) => tags.includes(tag))?.[1];
  if (!skill) continue;
  const band = skill + Math.floor(elo / 200), list = kept.get(band) || [];
  if (list.length < PER_BAND) kept.set(band, [...list, [id, fen, moves, elo, skill]]);
}
const rows = [...kept.values()].flat().sort((a, b) => a[3] - b[3]);
await writeFile(new URL('../solo/data/puzzles.json', import.meta.url), '[\n' + rows.map(row => JSON.stringify(row)).join(',\n') + '\n]\n');
console.log(rows.length, Object.fromEntries([...kept].map(([band, list]) => [band, list.length])));
