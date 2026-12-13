import { resourceTypes } from "./board";
import { canCoverResources, resourceCount, validResourceCounts, type ResourceCounts } from "./match";

export function validResourceSelection(cards: ResourceCounts, required: number, available: ResourceCounts) {
  return validResourceCounts(cards) && resourceCount(cards) === required && canCoverResources(available, cards);
}

export function selectedResource(cards: ResourceCounts) {
  if (!validResourceCounts(cards) || resourceCount(cards) !== 1) return;
  return resourceTypes.find((resource) => cards[resource] === 1);
}
