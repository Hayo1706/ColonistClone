import type { BuildChoices } from "../building";
import type { MatchPolicy } from "../matchPolicy";
import { buildKinds } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";
import type { BotContext } from "./botContext";
import type { BotAction } from "./plans";

// The random profile: any legal build, a development card, or the end of the turn.
export function randomBotAction(_policy: MatchPolicy, state: MatchState, ctx: BotContext, build: BuildChoices): BotAction | undefined {
  const actions: BotAction[] = buildKinds.flatMap((kind) =>
    build.options[kind].map((target) => ({ type: "build" as const, kind, target })));
  if (build.canBuyDevelopment) actions.push({ type: "buyDevelopment" });
  if (!state.setup) actions.push({ type: "end" });
  return actions[Math.floor(ctx.random() * actions.length)];
}
