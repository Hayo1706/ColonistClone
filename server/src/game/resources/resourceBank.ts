import { isMatchBot, playableDevelopmentCards, type ResourceCounts } from "../../../../shared/match";
import { copiesPerResource, resourceTypes, type Resource } from "../../../../shared/board";
import type { MatchState } from "../turn/turns";

function hasGodMode(state: MatchState, playerId: string) {
  return state.godMode === true && !isMatchBot(playerId) &&
    (!state.playtestBots || state.players.find(({ id }) => !isMatchBot(id))?.id === playerId);
}

export function resourceBank(state: MatchState): Record<Resource, number> {
  const hands = Object.entries(state.hands).flatMap(([id, hand]) => hasGodMode(state, id) ? [] : [hand]);
  return Object.fromEntries(resourceTypes.map((resource) => {
    const held = hands.reduce((total, hand) => total + (hand.resources[resource] ?? 0), 0);
    return [resource, Math.max(0, copiesPerResource - held)];
  })) as Record<Resource, number>;
}

export function restockGodHands(state: MatchState) {
  if (!state.godMode) return;
  for (const [id, hand] of Object.entries(state.hands)) {
    if (!hasGodMode(state, id)) continue;
    for (const resource of resourceTypes) hand.resources[resource] = 10;
    for (const card of playableDevelopmentCards) hand.development[card] = 10;
  }
}

export function payResources(hand: ResourceCounts, cost: ResourceCounts) {
  for (const resource of resourceTypes) {
    if (cost[resource]) hand[resource] = (hand[resource] ?? 0) - cost[resource];
  }
}
