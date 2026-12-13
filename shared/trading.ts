import { copiesPerResource, resourceTypes } from "./board";
import {
  canCoverResources, resourceCount, validResourceCounts, type BankTradeRate, type BankTradeRates, type ResourceCounts,
  type TradeOffer,
} from "./match";

export function isTradeRecipient(offer: TradeOffer, playerId: string) {
  return offer.fromPlayerId !== playerId && (!offer.toPlayerId || offer.toPlayerId === playerId);
}

export function canAcceptTrade(offer: TradeOffer, playerId: string, hand: ResourceCounts) {
  return isTradeRecipient(offer, playerId) && !offer.responses[playerId] && canCoverResources(hand, offer.receive);
}

export function isTradeResponder(offer: TradeOffer, playerId: string) {
  return isTradeRecipient(offer, playerId) && offer.responses[playerId] !== "declined";
}

function hasTradeTerms(cards: ResourceCounts) {
  return validResourceCounts(cards) && resourceCount(cards) > 0 &&
    Object.values(cards).every((count) => count <= copiesPerResource);
}

export function canOfferTrade(hand: ResourceCounts, give: ResourceCounts, receive: ResourceCounts) {
  return hasTradeTerms(give) && hasTradeTerms(receive) && canCoverResources(hand, give);
}

export function canTradeWithBank(
  hand: ResourceCounts, give: ResourceCounts, receive: ResourceCounts, bank: ResourceCounts, rates: BankTradeRates,
) {
  return canOfferTrade(hand, give, receive) && validBankTrade(give, receive, bank, rates);
}

function possibleTradeOutputs(paid: number, rates: BankTradeRate[], limit: number) {
  const outputs = Array.from({ length: paid + 1 }, () => new Set<number>());
  outputs[0].add(0);
  for (let count = 1; count <= paid; count += 1) {
    for (const rate of rates) {
      if (count < rate.give) continue;
      for (const output of outputs[count - rate.give]) {
        if (output + rate.receive <= limit) outputs[count].add(output + rate.receive);
      }
    }
  }
  return outputs[paid];
}

function validBankTrade(give: ResourceCounts, receive: ResourceCounts, bank: ResourceCounts, rates: BankTradeRates) {
  const total = resourceCount(receive);
  if (!canCoverResources(bank, receive)) return false;
  let totals = new Set([0]);
  for (const resource of resourceTypes) {
    // Payments of this resource can only fund cards of other resource types.
    const limit = total - (receive[resource] ?? 0);
    const outputs = possibleTradeOutputs(give[resource] ?? 0, rates[resource], limit);
    const combined = new Set<number>();
    for (const previous of totals) {
      for (const output of outputs) {
        if (previous + output <= total) combined.add(previous + output);
      }
    }
    if (!combined.size) return false;
    totals = combined;
  }
  return totals.has(total);
}
