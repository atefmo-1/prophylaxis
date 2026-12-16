// The sounds pieces make: a knock on wood for a move, a sharper double one for a capture, two for castling, and a knock
// with a short ring for a check. They're worked out here, in code: nothing to download, and nobody else's recordings.
import { useState } from "react";
import { isCheck, playUci, sanOf } from "./rules";

export type Sound = "move" | "capture" | "castle" | "check";

// --- Which sound ---------------------------------------------------------------------------------------------------

export const soundOf = (san: string): Sound =>
  /[+#]/.test(san) ? "check" : san.startsWith("O-O") ? "castle" : san.includes("x") ? "capture" : "move";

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
    if (next && pieces(next) === pieces(to)) return soundOf(sanOf(from, lastMove));
    return isCheck(to) ? "check" : "move";
  }
  return changed(from, to) <= 4 ? "move" : null;
}

// --- What they sound like --------------------------------------------------------------------------------------------

// A small solid piece on a wooden board: a click as they touch, then the wood's own few notes, the high ones gone first.
const WOOD = [
  { hz: 230, level: 0.7, fade: 0.03 },
  { hz: 560, level: 1, fade: 0.02 }, // phone speakers hardly play anything below this
  { hz: 1240, level: 0.9, fade: 0.014 },
  { hz: 2500, level: 0.45, fade: 0.008 },
];
const RING = [
  { hz: 1175, level: 0.5, fade: 0.085 },
  { hz: 1760, level: 0.32, fade: 0.06 },
];

interface Knock {
  at: number; // seconds
  level: number;
  pitch: number; // 1 is the wood as it is
  ring?: boolean;
}
const KNOCKS: Record<Sound, Knock[]> = {
  move: [{ at: 0, level: 0.75, pitch: 1 }],
  capture: [
    { at: 0, level: 0.6, pitch: 1.5 }, // the pieces touch
    { at: 0.038, level: 0.9, pitch: 0.92 }, // and the new one lands
  ],
  castle: [
    { at: 0, level: 0.7, pitch: 1 },
    { at: 0.12, level: 0.7, pitch: 0.88 },
  ],
  check: [{ at: 0, level: 1, pitch: 1.12, ring: true }],
};

/** One sound as samples between -1 and 1. The same every time. */
export function render(sound: Sound, rate: number): Float32Array<ArrayBuffer> {
  const knocks = KNOCKS[sound];
  const last = knocks[knocks.length - 1];
  const out = new Float32Array(Math.ceil((last.at + (last.ring ? 0.45 : 0.2)) * rate));
  let seed = 1;
  for (const { at, level, pitch, ring } of knocks) {
    const notes = [...WOOD.map((n) => ({ ...n, hz: n.hz * pitch })), ...(ring ? RING : [])];
    const loudest = notes.reduce((a, n) => a + n.level, 0);
    const start = Math.round(at * rate);
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / rate;
      seed = (seed * 16807) % 2147483647; // noise, for the click
      const click = (seed / 1073741824 - 1) * 0.5 * Math.exp(-t / 0.0015);
      let v = click;
      for (const n of notes) v += n.level * Math.sin(2 * Math.PI * n.hz * t) * Math.exp(-t / n.fade);
      out[i] += (level * Math.min(1, t / 0.0005) * v) / loudest; // half a millisecond to start, so it doesn't crackle
    }
  }
  const end = Math.round(0.01 * rate);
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

function getAudio() {
  if (audio) return audio;
  // On an iPhone: mixes with music that's playing instead of stopping it, and keeps quiet when the phone is silenced.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = "ambient";
  const context = new AudioContext({ latencyHint: "interactive" });
  const sounds = new Map<Sound, AudioBuffer>();
  for (const name of Object.keys(KNOCKS) as Sound[]) {
    const samples = render(name, context.sampleRate);
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    sounds.set(name, buffer);
  }
  return (audio = { context, sounds });
}

export function play(sound: Sound | null) {
  if (!sound || !on || document.hidden) return;
  // Browsers hold sound back until the first click or key on a page; what was held back would all come out then.
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  const now = performance.now();
  if (now - last < GAP_MS) return;
  last = now;
  try {
    const { context, sounds } = getAudio();
    if (context.state !== "running") void context.resume().catch(() => undefined);
    const source = context.createBufferSource();
    source.buffer = sounds.get(sound)!;
    source.connect(context.destination);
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
