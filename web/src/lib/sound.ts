// The sounds pieces make: short marimba notes, a different little tune for each thing a move can be, and two more for a try
// in Practice, a puzzle or a key moment. They're worked out here, in code: nothing to download, and nobody else's recordings.
import { useState } from "react";
import { playUci, position, sanOf } from "./rules";

/** What the page makes of a move tried in Practice, a puzzle or a key moment. */
export type Verdict = "wrong" | "solved";
export type Sound = "move" | "capture" | "castle" | "check" | "promote" | "mate" | "draw" | Verdict;

// --- Which sound ---------------------------------------------------------------------------------------------------

/** A position that ends the game, or a check. Draws the players agree on, or by repetition, can't be seen on the board. */
function ending(fen: string): Sound | null {
  const pos = position(fen);
  if (pos.isCheckmate()) return "mate";
  if (pos.isStalemate() || pos.isInsufficientMaterial()) return "draw";
  return pos.isCheck() ? "check" : null;
}

/** The sound of a move. One that's several things at once sounds like the rarest: mate, draw, new queen, check, the rest. */
export function soundOf(fen: string, uci: string): Sound {
  const san = sanOf(fen, uci);
  const next = playUci(fen, uci);
  const end = next ? ending(next) : null;
  if (end && end !== "check") return end;
  if (san.includes("=")) return "promote";
  return end ?? (san.startsWith("O-O") ? "castle" : san.includes("x") ? "capture" : "move");
}

/** The sound of a move tried on the board: right or wrong, if the page says which. Mate sounds like mate. */
export function soundOfTry(fen: string, uci: string, verdict?: Verdict | void): Sound {
  if (verdict === "wrong") return "wrong";
  const own = soundOf(fen, uci);
  return verdict && own !== "mate" ? verdict : own;
}

const pieces = (fen: string) => fen.split(" ")[0];

/** How many squares differ between two positions: a move changes at most four (castling), forwards or back. */
function changed(a: string, b: string): number {
  const squares = (fen: string) => pieces(fen).replace(/\d/g, (n) => ".".repeat(Number(n)));
  const [x, y] = [squares(a), squares(b)];
  return [...x].filter((c, i) => c !== y[i]).length;
}

/**
 * The sound of the board going from one position to another; `lastMove` is the move that led to the new one, if it's
 * shown. One move forward sounds like that move. Back a move, or a jump within a game, is a piece being put down. Null
 * when nothing moved, or when another game's position was put on the board.
 */
export function soundBetween(from: string, to: string, lastMove?: string | null): Sound | null {
  if (pieces(from) === pieces(to)) return null;
  if (lastMove) {
    const next = playUci(from, lastMove);
    if (next && pieces(next) === pieces(to)) return soundOf(from, lastMove);
    return ending(to) ?? "move";
  }
  return changed(from, to) <= 4 ? "move" : null;
}

// --- What they sound like --------------------------------------------------------------------------------------------

// A wooden bar hit with a soft mallet: its note, and two higher ones that are gone almost at once.
const BAR = [
  { times: 1, level: 1, fade: 0.13 },
  { times: 3.98, level: 0.28, fade: 0.035 },
  { times: 9.9, level: 0.08, fade: 0.012 },
];
// The first echoes of a small room: how late, in seconds, and how strong.
const ECHOES = [[0.007, 0.14], [0.011, -0.11], [0.017, 0.1], [0.023, -0.08], [0.031, 0.064], [0.043, -0.05], [0.059, 0.036]];

const NOTES = { C4: 261.63, G4: 392, C5: 523.25, D5: 587.33, Eb5: 622.25, E5: 659.26, G5: 783.99, A5: 880, C6: 1046.5 };
/** Note, when it's hit (seconds), how hard, and how long it rings (1 is a plain bar). */
type Hit = [note: keyof typeof NOTES, at: number, level: number, ring: number];
// The levels make a move, a capture and the rest about as loud as they should be next to each other.
const TUNES: Record<Sound, Hit[]> = {
  move: [["C5", 0, 0.571, 0.7]],
  capture: [["G5", 0, 0.503, 0.5], ["C5", 0.06, 0.683, 0.8]],
  castle: [["C5", 0, 0.521, 0.7], ["E5", 0.13, 0.555, 0.8]],
  check: [["A5", 0, 0.461, 0.6], ["A5", 0.1, 0.487, 1]],
  promote: [["C5", 0, 0.467, 0.8], ["E5", 0.085, 0.511, 0.8], ["G5", 0.17, 0.554, 0.8], ["C6", 0.255, 0.598, 1.8]],
  mate: [
    ["G5", 0, 0.76, 0.9], ["E5", 0.11, 0.76, 0.9], ["C5", 0.22, 0.76, 0.9],
    ["C4", 0.37, 0.464, 2.6], ["G4", 0.37, 0.464, 2.6], ["C5", 0.37, 0.464, 2.6], ["E5", 0.37, 0.464, 2.6],
  ],
  draw: [["D5", 0, 0.471, 1], ["D5", 0.2, 0.441, 1.6]],
  wrong: [["Eb5", 0, 0.573, 0.8], ["C5", 0.13, 0.607, 1.2]],
  solved: [["G5", 0, 0.491, 0.8], ["C6", 0.1, 0.583, 1.6]],
};

/** One sound as samples between -1 and 1. The same every time. */
export function render(sound: Sound, rate: number): Float32Array<ArrayBuffer> {
  const hits = TUNES[sound];
  const seconds = Math.max(...hits.map(([, at, , ring]) => at + BAR[0].fade * ring * 5)) + 0.06;
  const dry = new Float32Array(Math.ceil(seconds * rate));
  const low = Math.exp((-2 * Math.PI * 4000) / rate); // the mallet's tap: noise between 400 and 4,000 Hz
  const high = Math.exp((-2 * Math.PI * 400) / rate);
  let seed = 1;
  for (const [note, at, level, ring] of hits) {
    const start = Math.round(at * rate);
    let [a, b, c] = [0, 0, 0];
    for (let i = start; i < Math.min(dry.length, start + 0.021 * rate); i++) {
      const t = (i - start) / rate;
      seed = (seed * 16807) % 2147483647;
      a += (1 - low) * (seed / 1073741824 - 1 - a);
      b += (1 - low) * (a - b);
      c += (1 - high) * (b - c);
      dry[i] += level * 0.12 * (b - c) * Math.min(1, t / 0.0003) * Math.exp(-t / 0.003);
    }
    for (const { times, level: part, fade } of BAR) {
      const gone = times === 1 ? fade * ring : fade; // only the note itself rings longer
      const step = 2 * Math.PI * NOTES[note] * times;
      for (let i = start; i < Math.min(dry.length, start + gone * 7 * rate); i++) {
        const t = (i - start) / rate;
        dry[i] += level * 0.36 * part * Math.sin(step * t) * Math.min(1, t / 0.001) * Math.exp(-t / gone);
      }
    }
  }
  const out = dry.slice();
  for (const [late, strength] of ECHOES) {
    const d = Math.round(late * rate);
    let soft = 0; // walls give back less of the high notes
    for (let i = d; i < out.length; i++) {
      soft += 0.45 * (dry[i - d] - soft);
      out[i] += strength * soft;
    }
  }
  const end = Math.round(0.05 * rate);
  for (let i = 0; i < end; i++) out[out.length - 1 - i] *= i / end;
  return out;
}

// --- Playing them ----------------------------------------------------------------------------------------------------

const KEY = "coach.sounds";
function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}
let on = read();

const GAP_MS = 60; // holding an arrow key down runs through a game faster than this
let last = -Infinity;
let audio: { context: AudioContext; sounds: Map<Sound, AudioBuffer> } | null = null;
let playing: GainNode | null = null;

function getAudio() {
  if (audio) return audio;
  // On an iPhone: mixes with music that's playing instead of stopping it, and keeps quiet when the phone is silenced.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "ambient";
  const context = new AudioContext({ latencyHint: "interactive" });
  return (audio = { context, sounds: new Map() });
}

/** A sound, worked out the first time it's needed. */
function bufferOf(sound: Sound): AudioBuffer {
  const { context, sounds } = getAudio();
  const made = sounds.get(sound);
  if (made) return made;
  const samples = render(sound, context.sampleRate);
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.copyToChannel(samples, 0);
  sounds.set(sound, buffer);
  return buffer;
}

export function play(sound: Sound | null) {
  if (!sound || !on || document.hidden) return;
  // Browsers hold sound back until the first click or key on a page; what was held back would all come out then.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  const now = performance.now();
  if (now - last < GAP_MS) return;
  last = now;
  try {
    const { context } = getAudio();
    if (context.state !== "running") void context.resume().catch(() => undefined);
    const source = context.createBufferSource();
    source.buffer = bufferOf(sound);
    // The notes ring on, so the last sound makes way for this one: stepping quickly through a game never piles them up.
    playing?.gain.setTargetAtTime(0, context.currentTime, 0.02);
    playing = context.createGain();
    source.connect(playing).connect(context.destination);
    source.start();
  } catch {
    // No sound on this device: the board works the same.
  }
}

/** Whether pieces make a sound, remembered in this browser. */
export function useSounds() {
  const [choice, setChoice] = useState(on);
  const set = (next: boolean) => {
    on = next;
    setChoice(next);
    try {
      if (next) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, "off");
    } catch {
      // Storage unavailable: the choice still applies for this visit.
    }
    play("move"); // so you hear what you turned on
  };
  return [choice, set] as const;
}
