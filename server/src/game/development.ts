import { resetDryStreak } from "./resources/dryStreak";
import { checkVictory } from "./scoring/scoring";
import { resourceTypes, type Resource } from "../../../shared/board";
import {
  costs, playableDevelopmentCards, type MatchAction, type DevelopmentAvailability, type DevelopmentStatus,
  type DevelopmentStep, type PlayableDevelopmentCard,
  type ResourceCounts,
} from "../../../shared/match";
import { robberTargets } from "./robber";
import { pauseTurn, startOrResumeTurn, turnClockOpen, type MatchState } from "./turn/turns";
import { payResources, resourceBank, validResourceCounts } from "./resources/resourceBank";
import type { CardEffects } from "./cardEffects";
import { buildOptions } from "./building";

function harvestSize(bank: Record<Resource, number>) {
  return Math.min(2, Object.values(bank).reduce((sum, count) => sum + count, 0));
}

export function developmentAvailabilityFor(
  state: MatchState, playerId: string, now: number, ready: boolean, bank: Record<Resource, number>,
): DevelopmentAvailability {
  const hand = state.hands[playerId]?.development;
  const { activated, bought } = state.developmentThisTurn;
  const active = state.players[state.activeSeat]?.id === playerId;
  const availability: DevelopmentAvailability = {};
  for (const card of playableDevelopmentCards) {
    const count = hand?.[card] ?? 0;
    if (count === 0) continue;
    const status: DevelopmentStatus = !ready || state.winnerId ? "waiting"
      : !active || state.setup ? "turn"
      : count <= (bought[card] ?? 0) ? "new"
      : activated ? "used"
      : state.robberPhase || state.developmentChoice || state.roadBuildingRemaining || !turnClockOpen(state, now) ? "waiting"
      : card === "guard" && robberTargets(state).length === 0 ? "noTarget"
      : card === "roadCrew" && !buildOptions(state, playerId, true, true).options.road.length ? "noTarget"
      : card === "harvest" && harvestSize(bank) < 2 ? "bank"
      : "ready";
    availability[card] = status;
  }
  return availability;
}

export function playDevelopment(state: MatchState, playerId: string, card: PlayableDevelopmentCard, now: number) {
  if (developmentAvailabilityFor(state, playerId, now, true, resourceBank(state))[card] !== "ready") return false;

  const hand = state.hands[playerId].development;
  hand[card] = (hand[card] ?? 0) - 1;
  state.developmentThisTurn.activated = true;
  if (card === "guard") {
    state.robberCardsPlayed[playerId] = (state.robberCardsPlayed[playerId] ?? 0) + 1;
    state.robberPhase = { rollId: state.revision, discards: {}, discardDeadline: null };
  } else if (card === "roadCrew") {
    state.roadBuildingRemaining = 2;
    startOrResumeTurn(state, now);
  } else {
    pauseTurn(state, now);
    state.developmentChoice = card;
  }
  return true;
}

function resolveDevelopment(state: MatchState, playerId: string, cards: ResourceCounts): false | CardEffects {
  const choice = state.developmentChoice;
  if (!choice || !validResourceCounts(cards)) return false;
  const total = Object.values(cards).reduce((sum, count) => sum + count, 0);
  const hand = state.hands[playerId].resources;
  const effects: CardEffects = {};
  if (choice === "harvest") {
    const bank = resourceBank(state);
    if (total !== harvestSize(bank) || resourceTypes.some((resource) => (cards[resource] ?? 0) > bank[resource])) return false;
    for (const resource of resourceTypes) {
      const count = cards[resource] ?? 0;
      if (count > 0) hand[resource] = (hand[resource] ?? 0) + count;
    }
    if (total > 0) effects.takeTwo = { playerId, cards };
  } else {
    if (total !== 1) return false;
    const resource = resourceTypes.find((resource) => cards[resource] === 1);
    if (!resource) return false;
    for (const { id } of state.players) {
      if (id === playerId) continue;
      const other = state.hands[id].resources;
      const count = other[resource] ?? 0;
      if (count > 0) {
        hand[resource] = (hand[resource] ?? 0) + count;
        other[resource] = 0;
        (effects.takeAllMovements ??= []).push({ fromPlayerId: id, toPlayerId: playerId, resource, count });
      }
    }
  }
  state.developmentChoice = null;
  return effects;
}

export function developmentStepFor(state: MatchState, playerId: string, bank: Record<Resource, number>): DevelopmentStep | null {
  if (state.roadBuildingRemaining) {
    return state.players[state.activeSeat]?.id === playerId
      ? { type: "roads", remaining: state.roadBuildingRemaining } : { type: "waiting" };
  }
  const card = state.developmentChoice;
  if (!card) return null;
  return state.players[state.activeSeat]?.id === playerId
    ? { type: "choose", card, required: card === "harvest" ? harvestSize(bank) : 1 }
    : { type: "waiting" };
}

export function applyDevelopmentChoice(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "chooseDevelopment" }>, now: number): false | CardEffects {
  const effects = resolveDevelopment(state, ownerId, action.cards);
  if (!effects) return false;
  if (effects.takeTwo || effects.takeAllMovements?.length) resetDryStreak(state, ownerId);
  state.revision += 1;
  startOrResumeTurn(state, now);
  return effects;
}

export function applyDevelopmentPlay(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "playDevelopment" }>, now: number): false | CardEffects {
  if (!playDevelopment(state, ownerId, action.card, now)) return false;
  if (action.card === "guard") {
    checkVictory(state);
    if (!state.winnerId) startOrResumeTurn(state, now);
  }
  state.revision += 1;
  return {};
}

export function applyDevelopmentPurchase(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "buyDevelopment" }>): false | CardEffects {
  const { purchaseId } = action;
  const { bought, purchaseIds } = state.developmentThisTurn;
  if (!buildOptions(state, ownerId, true).canBuyDevelopment || (purchaseId && purchaseIds.includes(purchaseId))) return false;
  const hand = state.hands[ownerId];
  const [card] = state.deck.splice(Math.floor(Math.random() * state.deck.length), 1);
  payResources(hand.resources, costs.development);
  hand.development[card] = (hand.development[card] ?? 0) + 1;
  const effects: CardEffects = { purchase: { playerId: ownerId, card } };
  if (purchaseId) purchaseIds.push(purchaseId);
  if (card !== "bonusPoint") {
    bought[card] = (bought[card] ?? 0) + 1;
  }
  checkVictory(state);
  state.revision += 1;
  return effects;
}

export function parseDevelopmentAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "buyDevelopment") {
    const purchaseId = "purchaseId" in command ? command.purchaseId : undefined;
    if (purchaseId !== undefined && (typeof purchaseId !== "string" || !/^[\da-f-]{36}$/i.test(purchaseId))) return;
    return { type: "buyDevelopment", purchaseId };
  }
  if (command.type === "playDevelopment" && "card" in command) {
    const card = playableDevelopmentCards.find((candidate) => candidate === command.card);
    if (!card) return;
    return { type: "playDevelopment", card };
  }
  if (command.type === "chooseDevelopment" && "cards" in command && validResourceCounts(command.cards)) {
    return { type: "chooseDevelopment", cards: command.cards };
  }
}
