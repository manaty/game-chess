// Short synthesised sounds: no audio files to download, and silent until the first touch, as browsers require.
/** What a change of position sounds like, or null. A new game or a new puzzle changes too many squares to be a move. */
export function moveSound(before, after, check) {
  const changed = after.filter((piece, index) => piece !== before[index]).length;
  if (!changed || changed > 4) return null;
  if (check) return 'check';
  return after.filter(Boolean).length < before.filter(Boolean).length ? 'capture' : 'move';
}
// Each note: pitch, start and length in seconds, then the pitch it slides to and the wave.
const note = (pitch, at, length, to = pitch, wave = 'triangle') => ({ pitch, at, length, to, wave });
const run = (pitches, step, length, wave) => pitches.map((pitch, i) => note(pitch, i * step, i === pitches.length - 1 ? length * 2.5 : length, pitch, wave));
const TUNES = {
  win: [note(523, 0.2, 0.16), note(659, 0.34, 0.16), note(784, 0.48, 0.34)], draw: [note(523, 0.2, 0.18), note(523, 0.4, 0.26)], loss: [note(440, 0.2, 0.2), note(349, 0.4, 0.34)],
  good: [note(659, 0.14, 0.12), note(988, 0.25, 0.24)], wrong: [note(247, 0.02, 0.2)],
};
const MOVES = {
  wood: { knock: 1, check: [note(660, 0.02, 0.12), note(880, 0.12, 0.16)] },
  soft: { move: [note(392, 0, 0.13, 392, 'sine')], capture: [note(392, 0, 0.1, 392, 'sine'), note(294, 0.08, 0.16, 294, 'sine')], check: [note(523, 0, 0.14, 523, 'sine'), note(698, 0.12, 0.22, 698, 'sine')] },
  arcade: { move: [note(330, 0, 0.06, 440, 'square')], capture: [note(520, 0, 0.14, 130, 'square')], check: run([880, 660, 880], 0.08, 0.07, 'square') },
};
const BRILLIANT = {
  sparkle: run([1047, 1319, 1568, 2093, 2637], 0.07, 0.18, 'sine'), fanfare: [...run([523, 523, 523, 784], 0.13, 0.12, 'sawtooth'), note(659, 0.39, 0.3, 659, 'sawtooth')],
  levelup: run([392, 494, 587, 784, 988, 1175], 0.06, 0.08, 'square'), coin: [note(988, 0, 0.08, 988, 'square'), note(1319, 0.08, 0.4, 1319, 'square')], none: [],
};
const BLUNDER = {
  trombone: [note(294, 0, 0.28, 290, 'sawtooth'), note(277, 0.3, 0.28, 272, 'sawtooth'), note(262, 0.6, 0.28, 257, 'sawtooth'), note(247, 0.9, 0.7, 208, 'sawtooth')],
  buzzer: [note(140, 0, 0.4, 132, 'sawtooth'), note(147, 0, 0.4, 139, 'square')], fall: [note(1300, 0, 0.7, 180, 'sine'), note(110, 0.72, 0.2, 55, 'sine')], boom: [note(130, 0, 0.6, 32, 'sine'), note(90, 0, 0.35, 28, 'square')], none: [],
};
/** What the player can choose; the first of each list is the default. */
export const CHOICES = { moves: Object.keys(MOVES), brilliant: Object.keys(BRILLIANT), blunder: Object.keys(BLUNDER) };
export const cleanChoice = saved => Object.fromEntries(Object.entries(CHOICES).map(([key, list]) => [key, list.includes(saved?.[key]) ? saved[key] : list[0]]));
/** The notes of one event under the player's choices. */
export function tuneOf(kind, choice) {
  if (kind === 'brilliant') return BRILLIANT[choice.brilliant]; if (kind === 'blunder') return BLUNDER[choice.blunder];
  return TUNES[kind] || MOVES[choice.moves][kind] || [];
}

export function createSounds({ muted = false, choice } = {}) {
  let context = null, noise = null;
  function unlock(force) {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext; if (!Audio || (api.muted && force !== true)) return null;
    try { context ||= new Audio(); return context.state === 'running' ? null : context.resume().catch(() => {}); } catch { return null; /* sounds are optional */ }
  }
  function fade(source, at, length, volume, filter) {
    const gain = context.createGain(); gain.gain.setValueAtTime(volume, at); gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    (filter ? source.connect(filter) : source).connect(gain); gain.connect(context.destination); source.start(at); source.stop(at + length);
  }
  /** A wooden piece put down: a dull body and a short click. */
  function knock(delay, volume = 1) {
    const at = context.currentTime + delay, body = context.createOscillator(); body.frequency.setValueAtTime(230, at); body.frequency.exponentialRampToValueAtTime(110, at + 0.07);
    fade(body, at, 0.09, 0.45 * volume);
    if (!noise) { noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.05), context.sampleRate); const data = noise.getChannelData(0); for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1; }
    const click = context.createBufferSource(), filter = context.createBiquadFilter(); click.buffer = noise; filter.type = 'bandpass'; filter.frequency.value = 1500;
    fade(click, at, 0.045, 0.5 * volume, filter);
  }
  function sound(kind) {
    if (!kind || context?.state !== 'running') return;
    try {
      if (['move', 'capture', 'check'].includes(kind) && MOVES[api.choice.moves].knock) { knock(0); if (kind === 'capture') knock(0.07, 0.8); }
      for (const { pitch, at, length, to, wave } of tuneOf(kind, api.choice)) {
        const tone = context.createOscillator(), start = context.currentTime + at; tone.type = wave; tone.frequency.setValueAtTime(pitch, start); tone.frequency.exponentialRampToValueAtTime(to, start + length);
        fade(tone, start, length, wave === 'square' || wave === 'sawtooth' ? 0.08 : 0.18);
      }
    } catch { /* sounds are optional */ }
  }
  const api = {
    muted, choice: cleanChoice(choice),
    play(kind) { if (!api.muted) sound(kind); },
    /** Lets the player hear a choice, even with the sounds off. */
    async preview(kind) { await unlock(true); sound(kind); },
    toggle() { api.muted = !api.muted; if (!api.muted) api.preview('move'); return api.muted; },
  };
  // iOS only starts audio from a finished touch, and stops it again when the page was in the background.
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) globalThis.addEventListener?.(type, unlock, { capture: true, passive: true });
  return api;
}
