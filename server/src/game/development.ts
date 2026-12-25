import { consumeEffect } from "./playerEffects";
import type { MatchPolicy } from "./matchPolicy";
import { checkVictory } from "./scoring/scoring";
import { resourceTypes, type Resource } from "../../../shared/board";
import {
  playableDevelopmentCards, resourceCount, validResourceCounts, type MatchAction, type DevelopmentAvailability, type DevelopmentStatus,
  type DevelopmentStep, type PlayableDevelopmentCard,
  type CardCounts, type DevelopmentCard, type ResourceCounts,
} from "../../../shared/match";
import { selectedResource, validResourceSelection } from "../../../shared/resourceSelection";
import { robberTargets } from "./robber";
import { addActionTime, pauseTurn, startOrResumeTurn, turnClockOpen, type MatchState } from "./turn/turns";
import { payResources, resourceBank, resourcesIn } from "./resources/resourceBank";
import type { CardEffects } from "./cardEffects";
import { rulesForPlayer } from "./playerRules";
import { draw } from "./random";
import { buildOptions } from "./building";
import { waitingForAnswer } from "./turn/pendingSteps";

function harvestSize(bank: Record<Resource, number>) {
  return Math.min(2, resourceCount(resourcesIn(bank)));
}

export function developmentAvailabilityFor(
  policy: MatchPolicy, state: MatchState, playerId: string, now: number, ready: boolean, bank: Record<Resource, number>,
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
      : waitingForAnswer(state) || state.roadBuildingRemaining || !turnClockOpen(state, now) ? "waiting"
      : card === "guard" && robberTargets(state).length === 0 ? "noTarget"
      : card === "roadCrew" && !hasRouteTarget(policy, state, playerId) ? "noTarget"
      : card === "harvest" && harvestSize(bank) < 2 ? "bank"
      : "ready";
    availability[card] = status;
  }
  return availability;
}

function hasRouteTarget(policy: MatchPolicy, state: MatchState, playerId: string) {
  const { road, ship } = buildOptions(policy, state, rulesForPlayer(state, playerId), true, true).options;
  return road.length > 0 || ship.length > 0;
}

function playDevelopment(policy: MatchPolicy, state: MatchState, playerId: string, card: PlayableDevelopmentCard, now: number) {
  if (developmentAvailabilityFor(policy, state, playerId, now, true, resourceBank(state))[card] !== "ready") return false;

  const hand = state.hands[playerId].development;
  hand[card] = (hand[card] ?? 0) - 1;
  state.developmentThisTurn.activated = true;
  addActionTime(state);
  if (card === "guard") {
    state.robberCardsPlayed[playerId] = (state.robberCardsPlayed[playerId] ?? 0) + 1;
    state.robberPhase = { rollId: state.revision, discards: {}, discardDeadline: null };
  } else if (card === "roadCrew") {
    state.roadBuildingRemaining = 2;
    startOrResumeTurn(policy, state, now);
  } else {
    state.developmentChoice = card;
    startDevelopmentChoiceTimer(state, now);
  }
  return true;
}

// The turn clock stands still while a player picks cards, so the pick has its own deadline.
export function startDevelopmentChoiceTimer(state: MatchState, now: number) {
  pauseTurn(state, now);
  state.developmentChoiceDeadline = now + Math.max(10_000, state.settings.turnSeconds * 500);
}

// The pick for a player who ran out of time. Take All only considers resources another player holds.
export function automaticDevelopmentCards(state: MatchState, playerId: string): ResourceCounts {
  const cards: ResourceCounts = {};
  const take = (options: readonly Resource[]) => {
    const resource = options[Math.floor(draw(state) * options.length)];
    cards[resource] = (cards[resource] ?? 0) + 1;
  };
  if (state.developmentChoice === "harvest") {
    const bank = resourcesIn(resourceBank(state));
    for (let left = harvestSize(bank); left > 0; left -= 1) {
      take(resourceTypes.filter((resource) => bank[resource] > (cards[resource] ?? 0)));
    }
    return cards;
  }
  const held = resourceTypes.filter((resource) =>
    state.players.some(({ id }) => id !== playerId && (state.hands[id].resources[resource] ?? 0) > 0));
  take(held.length ? held : resourceTypes);
  return cards;
}

function resolveDevelopment(state: MatchState, playerId: string, cards: CardCounts): false | CardEffects {
  const choice = state.developmentChoice;
  if (!choice) return false;
  const hand = state.hands[playerId].resources;
  const effects: CardEffects = {};
  if (choice === "harvest") {
    const bank = resourcesIn(resourceBank(state));
    const required = harvestSize(bank);
    if (!validResourceSelection(cards, required, bank)) return false;
    for (const resource of resourceTypes) {
      const count = cards[resource] ?? 0;
      if (count > 0) hand[resource] = (hand[resource] ?? 0) + count;
    }
    if (required > 0) effects.takeTwo = { playerId, cards };
  } else {
    const resource = selectedResource(cards);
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
  delete state.developmentChoiceDeadline;
  return effects;
}

export function developmentStepFor(state: MatchState, playerId: string, bank: Record<Resource, number>): DevelopmentStep | null {
  if (state.roadBuildingRemaining) {
    return state.players[state.activeSeat]?.id === playerId
      ? { type: "roads", remaining: state.roadBuildingRemaining } : { type: "waiting" };
  }
  const card = state.developmentChoice;
  if (!card) return null;
  const deadline = state.developmentChoiceDeadline;
  return state.players[state.activeSeat]?.id === playerId
    ? { type: "choose", card, required: card === "harvest" ? harvestSize(bank) : 1, deadline }
    : { type: "waiting", deadline };
}

export function applyDevelopmentChoice(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "chooseDevelopment" }>, now: number, ready: boolean): false | CardEffects {
  const effects = resolveDevelopment(state, ownerId, action.cards);
  if (!effects) return false;
  if (effects.takeTwo || effects.takeAllMovements?.length) policy.receivedResources(state, ownerId);
  state.revision += 1;
  if (ready) startOrResumeTurn(policy, state, now);
  return effects;
}

export function applyDevelopmentPlay(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "playDevelopment" }>, now: number): false | CardEffects {
  if (!playDevelopment(policy, state, ownerId, action.card, now)) return false;
  if (action.card === "guard") {
    checkVictory(state, now);
    if (!state.winnerId) startOrResumeTurn(policy, state, now);
  }
  state.revision += 1;
  return {};
}

export function applyDevelopmentPurchase(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "buyDevelopment" }>, now: number): false | CardEffects {
  const { purchaseId } = action;
  const { purchaseIds } = state.developmentThisTurn;
  const rules = rulesForPlayer(state, ownerId);
  if (!buildOptions(policy, state, rules, true).canBuyDevelopment || (purchaseId && purchaseIds.includes(purchaseId))) return false;
  const purchase = rules.purchase("development");
  if (purchase.effect && !consumeEffect(state, ownerId, purchase.effect)) return false;
  payResources(state.hands[ownerId].resources, purchase.cost);
  if (purchaseId) purchaseIds.push(purchaseId);

  const index = Math.floor(draw(state) * state.deck.length);
  const first = state.deck[index];
  if (rules.chooseDevelopmentPurchase) {
    // Each option is a different kind of card, so a deck with fewer kinds left offers fewer.
    const options = [first];
    while (options.length < 3) {
      const alternatives = state.deck.filter(card => !options.includes(card));
      if (!alternatives.length) break;
      options.push(alternatives[Math.floor(draw(state) * alternatives.length)]);
    }
    if (options.length > 1) {
      state.deadline ??= now + state.remainingMs;
      // Same turn-time bonus as a normal purchase, granted when the cards are paid for.
      addActionTime(state);
      state.developmentPurchase = { playerId: ownerId, options };
      state.revision += 1;
      return {};
    }
  }
  addActionTime(state);
  return grantPurchasedCard(state, ownerId, first, now, index);
}

export type DevelopmentPurchase = {
  playerId: string;
  options: DevelopmentCard[];
};

export function chooseDevelopmentPurchase(policy: MatchPolicy, state: MatchState, ownerId: string, card: DevelopmentCard, now: number, ready: boolean) {
  const purchase = state.developmentPurchase;
  if (!purchase || purchase.playerId !== ownerId || !purchase.options.includes(card) || !state.deck.includes(card)) return false;
  delete state.developmentPurchase;
  const effects = grantPurchasedCard(state, ownerId, card, now);
  if (ready && !state.winnerId) startOrResumeTurn(policy, state, now);
  return effects;
}

function grantPurchasedCard(state: MatchState, ownerId: string, card: DevelopmentCard, now: number, index = state.deck.indexOf(card)): CardEffects {
  state.deck.splice(index, 1);
  const hand = state.hands[ownerId].development;
  hand[card] = (hand[card] ?? 0) + 1;
  if (card !== "bonusPoint") {
    const { bought } = state.developmentThisTurn;
    bought[card] = (bought[card] ?? 0) + 1;
  }
  checkVictory(state, now);
  state.revision += 1;
  return { purchase: { playerId: ownerId, card } };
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
