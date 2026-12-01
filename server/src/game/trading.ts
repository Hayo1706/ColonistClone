import { copiesPerResource, resourceTypes } from "../../../shared/board";
import {
  bankTradeRates, bankTradeReceiveLimits, bankTradeSize, canCoverResources, maxTradeOffers, resourceCount,
  tradeResponseMs, type ResourceCounts, type TradeAction,
} from "../../../shared/match";
import { resourceBank } from "./resourceBank";
import type { CardEffects } from "./cardEffects";
import { validResourceCounts } from "./robber";
import { turnClockOpen, type MatchState } from "./turns";

function tradingOpen(state: MatchState, now: number) {
  return !state.setup && !state.winnerId && !state.robberPhase && !state.developmentChoice && !state.roadBuildingRemaining &&
    turnClockOpen(state, now);
}

function hasTerms(cards: ResourceCounts) {
  return validResourceCounts(cards) && Object.values(cards).some((count) => count > 0) &&
    Object.values(cards).every((count) => count <= copiesPerResource);
}

export function applyTrade(
  state: MatchState, playerId: string, action: TradeAction, now: number, revision: number,
): false | CardEffects {
  const hand = state.hands[playerId]?.resources;
  if (!hand || state.winnerId) return false;
  const open = tradingOpen(state, now);
  const activePlayerId = state.players[state.activeSeat]?.id;

  if (action.type === "bankTrade") {
    const { give, receive } = action;
    const rates = bankTradeRates(state.board, state.buildings, playerId);
    if (!open || activePlayerId !== playerId || !hasTerms(give) || !hasTerms(receive) ||
        !canCoverResources(hand, give) || resourceCount(receive) !== bankTradeSize(give, rates) ||
        !canCoverResources(bankTradeReceiveLimits(give, resourceBank(state), rates), receive)) return false;

    for (const resource of resourceTypes) {
      const difference = (receive[resource] ?? 0) - (give[resource] ?? 0);
      if (difference) hand[resource] = (hand[resource] ?? 0) + difference;
    }
    return { trade: { playerId, give, receive } };
  }

  if (action.type === "offerTrade") {
    const { toPlayerId, give, receive } = action;
    if (!open || activePlayerId !== playerId || playerId === toPlayerId || !state.players.some(({ id }) => id === toPlayerId) ||
        revision <= (state.lastTradeOfferRevision[playerId] ?? -1) ||
        !hasTerms(give) || !hasTerms(receive) || !canCoverResources(hand, give)) return false;

    state.lastTradeOfferRevision[playerId] = revision;
    state.tradeOffers.push({
      id: state.revision + 1, fromPlayerId: playerId, toPlayerId, give, receive, status: "offered", expiresAt: now + tradeResponseMs,
    });
    if (state.tradeOffers.length > maxTradeOffers) state.tradeOffers.shift();
    return {};
  }

  const index = state.tradeOffers.findIndex(({ id }) => id === action.offerId);
  const offer = state.tradeOffers[index];
  if (!offer || (playerId !== offer.fromPlayerId && playerId !== offer.toPlayerId)) return false;
  if (action.reply === "decline") {
    state.tradeOffers.splice(index, 1);
    return {};
  }
  if (!open || offer.fromPlayerId !== activePlayerId) return false;

  const from = state.hands[offer.fromPlayerId].resources;
  const to = state.hands[offer.toPlayerId].resources;
  if (!canCoverResources(from, offer.give) || !canCoverResources(to, offer.receive)) return false;
  if (action.reply === "accept") {
    if (playerId !== offer.toPlayerId || offer.status !== "offered") return false;
    offer.status = "accepted";
    offer.expiresAt = now + tradeResponseMs;
    return {};
  }
  if (playerId !== offer.fromPlayerId || offer.status !== "accepted") return false;

  for (const resource of resourceTypes) {
    const difference = (offer.receive[resource] ?? 0) - (offer.give[resource] ?? 0);
    if (difference === 0) continue;
    from[resource] = (from[resource] ?? 0) + difference;
    to[resource] = (to[resource] ?? 0) - difference;
  }
  state.tradeOffers.splice(index, 1);
  return { trade: { playerId, otherPlayerId: offer.toPlayerId, give: offer.give, receive: offer.receive } };
}
