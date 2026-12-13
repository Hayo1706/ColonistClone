import { resourceTypes } from "../../../../shared/board";
import type { MatchSnapshot, PrivateHand, ResourceCounts } from "../../../../shared/match";

export type CardFlight = MatchSnapshot & { animateRoll?: boolean; landed?: ResourceCounts };

export function arrivingResources(update: CardFlight): ResourceCounts {
  const arriving: ResourceCounts = {};
  function countArrival(cards?: ResourceCounts) {
    for (const resource of resourceTypes) {
      if (cards?.[resource]) arriving[resource] = (arriving[resource] ?? 0) + cards[resource];
    }
  }
  const payouts = [
    ...(update.animateRoll ? update.roll?.payouts ?? [] : []),
    ...(update.setupPayouts ?? []), ...(update.discoveryPayouts ?? []),
  ];
  for (const { tile, playerId, count } of payouts) {
    if (playerId !== update.yourId) continue;
    const terrain = update.board.tiles.find(({ q, r }) => q === tile.q && r === tile.r)?.terrain;
    if (terrain && terrain !== "desert" && terrain !== "gold") countArrival({ [terrain]: count });
  }
  countArrival(update.resourceChoiceCards ?? update.takeTwoCards);
  countArrival(update.tradeMovement?.receive);
  for (const movement of update.takeAllMovements ?? []) {
    if (movement.toPlayerId === update.yourId && movement.resource) countArrival({ [movement.resource]: movement.count });
  }
  const movement = update.cardMovement;
  if (movement?.type === "theft" && movement.toPlayerId === update.yourId && movement.resource) countArrival({ [movement.resource]: 1 });
  return arriving;
}

export function handBeforeArrivals(hand: PrivateHand, pending: CardFlight[]): PrivateHand {
  if (!pending.length) return hand;
  const resources = { ...hand.resources };
  const development = { ...hand.development };
  for (const update of pending) {
    const arriving = arrivingResources(update);
    for (const resource of resourceTypes) {
      const inFlight = (arriving[resource] ?? 0) - (update.landed?.[resource] ?? 0);
      if (inFlight > 0) resources[resource] = Math.max(0, (resources[resource] ?? 0) - inFlight);
    }
    const movement = update.cardMovement;
    if (movement?.type === "purchase") development[movement.card] = Math.max(0, (development[movement.card] ?? 0) - 1);
  }
  return { resources, development };
}
