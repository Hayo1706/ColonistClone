import { resourceTypes } from "./board";
import { canCoverResources, resourceCount, validResourceCounts, type CardCounts } from "./match";

export function validResourceSelection(cards: CardCounts, required: number, available: CardCounts) {
  return validResourceCounts(cards) && resourceCount(cards) === required && canCoverResources(available, cards);
}

export function selectedResource(cards: CardCounts) {
  if (!validResourceCounts(cards) || resourceCount(cards) !== 1) return;
  return resourceTypes.find((resource) => cards[resource] === 1);
}
