import { resourceTypes } from "../../../shared/board";
import { buildKinds, isMatchBot, type MatchAction, type ResourceCounts } from "../../../shared/match";
import { isTradeRecipient } from "../../../shared/trading";
import { buildOptions } from "../game/building";
import { resourceBank } from "../game/resources/resourceBank";
import { resourceChoiceFor } from "../game/resources/resourceChoice";
import { robberStepFor } from "../game/robber";
import { canRoll, turnClockOpen, type MatchState } from "../game/turn/turns";

type BotAction = Exclude<MatchAction, { type: "newGame" | "updateGameSetup" }>;

function randomItem<T>(items: readonly T[]): T | undefined {
  return items[Math.floor(Math.random() * items.length)];
}

function randomCards(available: ResourceCounts, count: number): ResourceCounts {
  const remaining = { ...available };
  const cards: ResourceCounts = {};
  for (let i = 0; i < count; i += 1) {
    const resource = randomItem(resourceTypes.filter((type) => (remaining[type] ?? 0) > 0));
    if (!resource) break;
    remaining[resource] = (remaining[resource] ?? 0) - 1;
    cards[resource] = (cards[resource] ?? 0) + 1;
  }
  return cards;
}

export function playtestBotAction(state: MatchState, now: number): { playerId: string; action: BotAction } | undefined {
  if (state.awaitingNewGame || state.winnerId) return;

  for (const { id } of state.players) {
    if (!isMatchBot(id)) continue;
    const discard = robberStepFor(state, id);
    if (discard?.type === "discard" && discard.required && now < discard.deadline) {
      return { playerId: id, action: { type: "discard", rollId: discard.rollId, cards: randomCards(state.hands[id].resources, discard.required) } };
    }
    const bank = resourceBank(state);
    const choice = resourceChoiceFor(state, id, bank);
    if (choice?.required && now < choice.deadline) {
      return { playerId: id, action: { type: "chooseResources", id: choice.id, cards: randomCards(bank, choice.required) } };
    }
    const offer = state.tradeOffers.find((offer) => isTradeRecipient(offer, id) && !offer.responses[id] &&
      (offer.expiresAt === undefined || now < offer.expiresAt));
    if (offer) return { playerId: id, action: { type: "replyTrade", offerId: offer.id, reply: "decline" } };
  }

  const playerId = state.players[state.activeSeat]?.id;
  if (!playerId || !isMatchBot(playerId)) return;
  if (canRoll(state, playerId, now, true)) return { playerId, action: { type: "roll" } };
  if (state.rollDeadline !== undefined || state.resourceChoicePhase || !turnClockOpen(state, now)) return;
  const robber = robberStepFor(state, playerId);
  if (robber?.type === "move") {
    const target = randomItem(robber.targets);
    return target && { playerId, action: { type: "moveRobber", target } };
  }
  if (robber?.type === "victim") {
    const victim = randomItem(robber.playerIds);
    return victim ? { playerId, action: { type: "chooseRobberVictim", playerId: victim } } : undefined;
  }
  if (state.robberPhase || state.developmentChoice) return;

  const build = buildOptions(state, playerId, true);
  const actions: BotAction[] = buildKinds.flatMap((kind) =>
    build.options[kind].map((target) => ({ type: "build" as const, kind, target })));
  if (!state.setup) {
    if (build.canBuyDevelopment) actions.push({ type: "buyDevelopment" });
    actions.push({ type: "end" });
  }
  const action = randomItem(actions);
  return action && { playerId, action };
}
