// The player model: levels, skills, style and the mistakes worth seeing again.
// Plain JSON with no clock or storage of its own, so it can be saved anywhere.
export const SKILLS = ['mate', 'hanging', 'fork', 'lines', 'discovered', 'trapped', 'endgame'];
const DAY = 86400000, STEPS = [1, 3, 7, 16, 35], FADE = 0.96;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const expected = (own, other) => 1 / (1 + 10 ** ((other - own) / 400));

export function createProfile({ name = '', elo = 600 } = {}) {
  return {
    version: 1, name, elo, rated: 0, puzzleElo: elo, puzzles: 0,
    skills: Object.fromEntries(SKILLS.map(skill => [skill, { ok: 0, missed: 0 }])),
    mistakes: [], games: [], seen: [], days: [], matches: [], learned: [], updated: 0,
  };
}

/** One person, two devices. Levels come from the copy used last; what was done is added up. */
export function mergeProfiles(a, b) {
  const [old, last] = a.updated > b.updated ? [b, a] : [a, b];
  const both = (key, size) => [...new Set([...old[key], ...last[key]])].slice(-size);
  const by = (key, id, size) => [...new Map([...old[key], ...last[key]].map(entry => [entry[id], entry])).values()].slice(-size);
  const learned = both('learned', 200);
  return {
    ...last, name: last.name || old.name, learned, seen: both('seen', 1500), matches: both('matches', 50), days: both('days', 1000).sort().slice(-400),
    mistakes: by('mistakes', 'fen', 200).filter(mistake => !learned.includes(mistake.fen)),
    games: by('games', 'at', 200).sort((x, y) => x.at - y.at).slice(-100),
  };
}

export function noteSkill(profile, skill, success) {
  const entry = profile.skills[skill];
  if (!entry) return;
  entry.ok *= FADE; entry.missed *= FADE; // recent play weighs more than old play
  entry[success ? 'ok' : 'missed'] += 1;
}
export const mastery = ({ ok, missed }) => (ok + 1) / (ok + missed + 2);
export const evidence = ({ ok, missed }) => ok + missed;
/** Weakest first. Skills never met sit in the middle, so they do get tried. */
export const weakest = profile => [...SKILLS].sort((a, b) => mastery(profile.skills[a]) - mastery(profile.skills[b]));

/** score: 1, 0.5 or 0. Returns the change. Games with hints or take-backs are not rated. */
export function rateGame(profile, botElo, score) {
  const before = profile.elo, k = profile.rated < 15 ? 48 : 24;
  profile.elo = clamp(Math.round(before + k * (score - expected(before, botElo))), 100, 3000);
  profile.rated++;
  return profile.elo - before;
}
/** A rated game with a friend, scored by the host. Each match counts once, even after a reload. */
export function rateMatch(profile, matchId, change) {
  if (profile.matches.includes(matchId)) return false;
  profile.matches = [...profile.matches, matchId].slice(-50);
  profile.elo = clamp(Math.round(profile.elo + change), 100, 3000);
  return true;
}
export function ratePuzzle(profile, puzzleElo, solved) {
  const before = profile.puzzleElo, k = profile.puzzles < 20 ? 48 : 20;
  profile.puzzleElo = clamp(Math.round(before + k * ((solved ? 1 : 0) - expected(before, puzzleElo))), 100, 3000);
  profile.puzzles++;
  return profile.puzzleElo - before;
}

export function addMistake(profile, { fen, good, played, skill, kind }, now) {
  if (profile.mistakes.some(mistake => mistake.fen === fen)) return;
  profile.learned = profile.learned.filter(other => other !== fen);
  profile.mistakes.push({ fen, good, played, skill, kind, step: 0, due: now });
  if (profile.mistakes.length > 200) profile.mistakes.shift();
}
export const dueMistakes = (profile, now) => profile.mistakes.filter(mistake => mistake.due <= now).sort((a, b) => a.due - b.due);
export function reviewMistake(profile, fen, solved, now) {
  const mistake = profile.mistakes.find(entry => entry.fen === fen);
  if (!mistake) return;
  if (!solved) { mistake.step = 0; mistake.due = now + DAY; return; }
  if (mistake.step >= STEPS.length) { profile.mistakes = profile.mistakes.filter(entry => entry !== mistake); profile.learned = [...profile.learned, fen].slice(-200); return; }
  mistake.due = now + STEPS[mistake.step++] * DAY;
}

export function addGame(profile, game) {
  profile.games.push(game);
  if (profile.games.length > 100) profile.games.shift();
}
export function style(profile) {
  const games = profile.games.slice(-20).filter(game => game.style?.moves >= 8);
  if (games.length < 3) return null;
  const sum = key => games.reduce((total, game) => total + Number(game.style[key]), 0);
  const forcing = sum('forcing') / sum('moves'), seconds = sum('seconds') / sum('moves');
  return {
    games: games.length,
    temper: forcing > 0.36 ? 'attacking' : forcing < 0.22 ? 'calm' : 'balanced',
    pace: seconds < 5 ? 'fast' : seconds > 20 ? 'slow' : 'steady',
    castles: sum('castled') / games.length, earlyQueen: sum('earlyQueen') / games.length,
  };
}

/** Today's session: own mistakes first, then the two weakest skills, then a game. */
export function dailyPlan(profile, now) {
  const due = Math.min(5, dueMistakes(profile, now).length), [first, second] = weakest(profile);
  return [...(due ? [{ kind: 'mistakes', count: due }] : []), { kind: 'skill', skill: first, count: 5 }, { kind: 'skill', skill: second, count: 3 }, { kind: 'game' }];
}
export function markDay(profile, day) {
  if (!profile.days.includes(day)) profile.days = [...profile.days, day].sort().slice(-400);
}

export function pickPuzzle(puzzles, profile, skill, random = Math.random) {
  const pool = puzzles.filter(puzzle => !skill || puzzle.skill === skill), seen = new Set(profile.seen);
  const fresh = pool.filter(puzzle => !seen.has(puzzle.id)), target = profile.puzzleElo - 50;
  const near = (fresh.length ? fresh : pool).sort((a, b) => Math.abs(a.elo - target) - Math.abs(b.elo - target)).slice(0, 8);
  return near[Math.floor(random() * near.length)] || null;
}
export function markSeen(profile, id) { profile.seen = [...profile.seen.filter(other => other !== id), id].slice(-1500); }

/** A saved profile comes from a file anyone may have edited: keep only what has the right shape. */
export function restoreProfile(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1) throw new Error('badProfile');
  const number = (value, fallback, low, high) => (Number.isFinite(value) ? clamp(value, low, high) : fallback);
  const list = value => (Array.isArray(value) ? value : []), isFen = value => typeof value === 'string' && /^[pnbrqkPNBRQK1-8/]+ [wb] \S+ \S+ \d+ \d+$/.test(value);
  const isUci = value => typeof value === 'string' && /^([a-h][1-8]){2}[qrbn]?$/.test(value);
  const base = createProfile();
  return {
    ...base, name: String(raw.name ?? '').slice(0, 30),
    elo: Math.round(number(raw.elo, 600, 100, 3000)), rated: number(raw.rated, 0, 0, 1e6),
    puzzleElo: Math.round(number(raw.puzzleElo, 600, 100, 3000)), puzzles: number(raw.puzzles, 0, 0, 1e6),
    skills: Object.fromEntries(SKILLS.map(skill => [skill, { ok: number(raw.skills?.[skill]?.ok, 0, 0, 1e4), missed: number(raw.skills?.[skill]?.missed, 0, 0, 1e4) }])),
    mistakes: list(raw.mistakes).filter(m => m && isFen(m.fen) && list(m.good).length && m.good.every(isUci) && isUci(m.played)).slice(-200).map(m => ({
      fen: m.fen, good: m.good, played: m.played, kind: String(m.kind), skill: SKILLS.includes(m.skill) ? m.skill : null,
      step: Math.round(number(m.step, 0, 0, STEPS.length)), due: number(m.due, 0, 0, 1e14) })),
    games: list(raw.games).filter(game => game && typeof game === 'object' && game.style && list(game.moves).every(isUci)).slice(-100).map(game => ({
      at: number(game.at, 0, 0, 1e14), color: game.color === 'b' ? 'b' : 'w', bot: number(game.bot, 600, 0, 4000), ...(game.friend === true ? { friend: true } : {}), score: [0, 0.5, 1].includes(game.score) ? game.score : 0,
      change: number(game.change, 0, -200, 200), accuracy: number(game.accuracy, 0, 0, 100), moves: list(game.moves),
      style: { moves: number(game.style.moves, 0, 0, 1e3), forcing: number(game.style.forcing, 0, 0, 1e3), castled: game.style.castled === true, earlyQueen: game.style.earlyQueen === true, seconds: number(game.style.seconds, 0, 0, 1e6) } })),
    seen: list(raw.seen).filter(id => typeof id === 'string').slice(-1500),
    learned: list(raw.learned).filter(isFen).slice(-200), updated: number(raw.updated, 0, 0, 1e14),
    matches: list(raw.matches).filter(id => typeof id === 'string' && id.length < 60).slice(-50),
    days: list(raw.days).filter(day => /^\d{4}-\d\d-\d\d$/.test(day)).slice(-400),
  };
}
