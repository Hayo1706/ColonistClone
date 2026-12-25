import { isMatchBot, playableDevelopmentCards, type CardCounts } from "../../../../shared/match";
import { copiesPerResource, resourceTypes, type Resource } from "../../../../shared/board";
import { cardTypes, isResource, type Card } from "../../../../shared/cards";
import type { MatchState } from "../turn/turns";

function hasGodMode(state: MatchState, playerId: string) {
  return state.godMode === true && !isMatchBot(playerId) &&
    (!state.playtestBots || state.players.find(({ id }) => !isMatchBot(id))?.id === playerId);
}

// How many of a card a match has. Cards of a mode that is off have none.
function cardSupply(card: Card) {
  return isResource(card) ? copiesPerResource : 0;
}

// Every card left in the bank. Rules that hand out only resources use resourcesIn on the result.
export function resourceBank(state: MatchState): Record<Card, number> {
  const hands = Object.entries(state.hands).flatMap(([id, hand]) => hasGodMode(state, id) ? [] : [hand]);
  return Object.fromEntries(cardTypes.map((resource) => {
    const held = hands.reduce((total, hand) => total + (hand.resources[resource] ?? 0), 0);
    return [resource, Math.max(0, cardSupply(resource) - held)];
  })) as Record<Card, number>;
}

export function resourcesIn(cards: CardCounts) {
  return Object.fromEntries(resourceTypes.map((resource) => [resource, cards[resource] ?? 0])) as Record<Resource, number>;
}

export function restockGodHands(state: MatchState) {
  if (!state.godMode) return;
  for (const [id, hand] of Object.entries(state.hands)) {
    if (!hasGodMode(state, id)) continue;
    for (const resource of resourceTypes) hand.resources[resource] = 10;
    for (const card of playableDevelopmentCards) hand.development[card] = 10;
  }
}

export function payResources(hand: CardCounts, cost: CardCounts) {
  for (const resource of cardTypes) {
    if (cost[resource]) hand[resource] = (hand[resource] ?? 0) - cost[resource];
  }
}
