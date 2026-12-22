import assert from "node:assert/strict";
import test from "node:test";
import { playGame } from "../bot-lab/playGame";
import { pairJobs } from "../bot-lab/experiments";

test("the bot lab replays a board with the sides swapped", () => {
  const plan = { modes: ["standard"], seats: [3], dice: "both", maxGames: 2, stopWhenSure: false, seedOffset: 7 };
  const side = { difficulty: "hard", weights: {} };
  const [first, second] = pairJobs(plan, 0, [side, side], 1).map(playGame);
  // Identical bots on the same seed play the same game, so the winning seat changes sides.
  assert.notEqual(first.winner, null);
  assert.equal(first.turns, second.turns);
  assert.notEqual(first.winner, second.winner);
});
