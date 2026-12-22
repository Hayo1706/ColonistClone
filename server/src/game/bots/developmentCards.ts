import { resourceCount, type DevelopmentAvailability, type DevelopmentCard, type PlayableDevelopmentCard } from "../../../../shared/match";
import { robberTargets } from "../robber";
import { bestBy, missingCards, type BotContext } from "./botContext";
import { takeAllChoice, type wantsFor } from "./cards";
import { victoryValue, type BotAction, type Plan } from "./plans";
import { robberBurden, robberTargetValue } from "./robber";

type Wants = ReturnType<typeof wantsFor>;

// Whether one more Move Robber card takes or keeps Largest Army.
function armyGain(ctx: BotContext) {
  const { state, playerId } = ctx;
  if (!ctx.rules.largestArmyPoints || state.awardHolders.largestArmy === playerId) return false;
  const played = state.robberCardsPlayed[playerId] ?? 0;
  const rival = Math.max(0, ...state.players.filter(({ id }) => id !== playerId).map(({ id }) => state.robberCardsPlayed[id] ?? 0));
  return played + 1 >= 3 && played + 1 > rival;
}

function play(card: PlayableDevelopmentCard): BotAction {
  return { type: "playDevelopment", card };
}

// A development card worth playing now, before the bot builds.
export function developmentPlay(ctx: BotContext, availability: DevelopmentAvailability, plans: Plan[], wants: Wants): BotAction | undefined {
  const ready = (card: PlayableDevelopmentCard) => availability[card] === "ready";
  if (!ctx.profile.timesDevelopmentCards) {
    const card = (["harvest", "roadCrew", "guard", "tradeControl"] as const).find(ready);
    return card && play(card);
  }
  if (ready("guard")) {
    const best = Math.max(0, ...robberTargets(ctx.state).map((target) => robberTargetValue(ctx, target)));
    if (armyGain(ctx) || robberBurden(ctx) >= ctx.weights.guardBurden || best >= ctx.weights.guardTarget) return play("guard");
  }
  if (ready("tradeControl")) {
    const pick = takeAllChoice(ctx, wants);
    if (pick && pick.value >= ctx.weights.takeAllPlay) return play("tradeControl");
  }
  if (ready("harvest") && missingCards(ctx.hand, wants.now) > 0) return play("harvest");
  if (ready("roadCrew")) {
    const routes = plans.filter(({ action }) => action.type === "build" && (action.kind === "road" || action.kind === "ship"));
    if (routes.some(({ value }) => value >= ctx.weights.roadCrewRoute)) return play("roadCrew");
  }
}

// Development Scout offers up to three cards. Pick the one that helps most now.
export function chooseDevelopmentCard(ctx: BotContext, options: readonly DevelopmentCard[], plans: Plan[]) {
  const roads = plans.some(({ action, value }) => action.type === "build" && (action.kind === "road" || action.kind === "ship") && value >= 9);
  const worth: Record<DevelopmentCard, number> = {
    bonusPoint: victoryValue(ctx, 1),
    guard: 6 + (armyGain(ctx) ? ctx.rules.largestArmyPoints * 4 : 0),
    roadCrew: roads ? 8 : 3,
    harvest: 7,
    tradeControl: 6 + Math.min(4, resourceCount(ctx.bank) < 40 ? 2 : 0),
  };
  return bestBy(ctx, options, (card) => worth[card]) ?? options[0];
}
