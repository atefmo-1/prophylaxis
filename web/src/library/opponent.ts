// The opponent in "Win your won games": Maia, choosing each move as a player at your opponent's rating would, drawn from
// its chances rather than always the likeliest (checked against real games in ml/results/playout.md).
import { maiaRatings } from "../analysis/maia";
import { pick, type WonGame } from "../lib/wins";
import { getHuman } from "./reviewer";

/** The opponent's move after these positions (oldest first). Rejects if Maia can't run here. */
export async function opponentMove(game: WonGame, fens: string[], random = Math.random): Promise<string> {
  const maia = await getHuman();
  if (!maia) throw new Error("Maia unavailable");
  const { self, oppo } = maiaRatings(maia, { url: game.url, rating: game.rating, opp_rating: game.oppRating });
  const [chances] = await maia.predict([{ fens, self: oppo, oppo: self }]);
  const uci = pick(chances, random());
  if (!uci) throw new Error("no legal move");
  return uci;
}
