import { copiesPerResource, resourceTypes, type Resource } from "../../../shared/board";
import type { MatchState } from "./turns";

export function resourceBank(state: MatchState): Record<Resource, number> {
  const hands = Object.values(state.hands);
  return Object.fromEntries(resourceTypes.map((resource) => {
    const held = hands.reduce((total, hand) => total + (hand.resources[resource] ?? 0), 0);
    return [resource, Math.max(0, copiesPerResource - held)];
  })) as Record<Resource, number>;
}
