import { bestBy, type BotContext } from "./botContext";
import type { BotAction } from "./plans";
import { shipEndValue } from "./routes";

// Seafarers: sail an open ship when another side leads somewhere clearly better.
export function shipMove(ctx: BotContext, moves: Record<string, string[]>): BotAction | undefined {
  const candidates = Object.entries(moves).flatMap(([from, targets]) => {
    const current = shipEndValue(ctx, from);
    return targets.map((to) => ({ from, to, gain: shipEndValue(ctx, to, from) - current }));
  });
  const best = bestBy(ctx, candidates, ({ gain }) => gain);
  return best && best.gain > 3 ? { type: "moveShip", from: best.from, to: best.to } : undefined;
}
