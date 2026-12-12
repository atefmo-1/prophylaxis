// The caption for the numbered arrows on the board (lib/shapes.ts lineArrows): which move each number is, so the
// line can be read without finding every number on the board, and by a screen reader, which can't see the arrows.
import { Notation } from "./Notation";

const ROLES = ["your better move", "their reply", "your next move"];

export function LineKey({ sans }: { sans: string[] }) {
  if (sans.length < 2) return null;
  const parts = sans.map((san, i) => `${i + 1} ${san}, ${ROLES[i]}`);
  return (
    <p className="line-key">
      <Notation>{`On the board: ${parts.join("; ")}.`}</Notation>
    </p>
  );
}
