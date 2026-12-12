import { playableDevelopmentCards, type ResourceCounts } from "../../../../shared/match";
import { copiesPerResource, resourceTypes, type Resource } from "../../../../shared/board";
import type { MatchState } from "../turn/turns";

export function resourceBank(state: MatchState): Record<Resource, number> {
  const hands = state.godMode ? [] : Object.values(state.hands);
  return Object.fromEntries(resourceTypes.map((resource) => {
    const held = hands.reduce((total, hand) => total + (hand.resources[resource] ?? 0), 0);
    return [resource, Math.max(0, copiesPerResource - held)];
  })) as Record<Resource, number>;
}

export function restockGodHands(state: MatchState) {
  if (!state.godMode) return;
  for (const hand of Object.values(state.hands)) {
    for (const resource of resourceTypes) hand.resources[resource] = 10;
    for (const card of playableDevelopmentCards) hand.development[card] = 10;
  }
}

export function payResources(hand: ResourceCounts, cost: ResourceCounts) {
  for (const resource of resourceTypes) {
    if (cost[resource]) hand[resource] = (hand[resource] ?? 0) - cost[resource];
  }
}

export function validResourceCounts(value: unknown): value is ResourceCounts {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, count]) =>
      resourceTypes.some((resource) => resource === key) &&
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
}
