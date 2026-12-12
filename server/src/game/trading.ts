import { resetDryStreak } from "./resources/dryStreak";
import { copiesPerResource, resourceTypes } from "../../../shared/board";
import {
  bankTradeRate, tradeReplies, type MatchAction, validBankTrade, canCoverResources, maxTradeOffers,
  tradeResponseMs, type ResourceCounts, type TradeAction, type TradeOffer, type TradeReply, type TradeReplyTargets,
} from "../../../shared/match";
import { portBenefitsFor } from "./ports/portPriority";
import { resourceBank, validResourceCounts } from "./resources/resourceBank";
import type { CardEffects } from "./cardEffects";
import { startOrResumeTurn, turnClockOpen, type MatchState } from "./turn/turns";

export function tradingOpen(state: MatchState, now: number) {
  return !state.setup && !state.winnerId && !state.goldPhase && !state.robberPhase && !state.developmentChoice && !state.roadBuildingRemaining &&
    turnClockOpen(state, now);
}

function hasTerms(cards: ResourceCounts) {
  return validResourceCounts(cards) && Object.values(cards).some((count) => count > 0) &&
    Object.values(cards).every((count) => count <= copiesPerResource);
}

function applyTrade(
  state: MatchState, playerId: string, action: TradeAction, now: number, revision: number,
): false | CardEffects {
  const hand = state.hands[playerId]?.resources;
  if (!hand || state.winnerId) return false;
  const open = tradingOpen(state, now);
  const activePlayerId = state.players[state.activeSeat]?.id;

  if (action.type === "bankTrade") {
    const { give, receive } = action;
    const { rates } = portBenefitsFor(state, playerId);
    if (!open || activePlayerId !== playerId || !hasTerms(give) || !hasTerms(receive) ||
        !canCoverResources(hand, give) || !validBankTrade(give, receive, resourceBank(state), rates)) return false;

    for (const resource of resourceTypes) {
      const difference = (receive[resource] ?? 0) - (give[resource] ?? 0);
      if (difference) hand[resource] = (hand[resource] ?? 0) + difference;
    }
    return { trade: { playerId, give, receive } };
  }

  if (action.type === "offerTrade") {
    const { give, receive } = action;
    if (!open || activePlayerId !== playerId || state.players.length < 2 ||
        revision <= (state.lastTradeOfferRevision[playerId] ?? -1) ||
        !hasTerms(give) || !hasTerms(receive) || !canCoverResources(hand, give)) return false;

    state.lastTradeOfferRevision[playerId] = revision;
    state.tradeOffers.push({
      id: state.revision + 1, fromPlayerId: playerId, give, receive, responses: {}, expiresAt: now + tradeResponseMs,
    });
    if (state.tradeOffers.length > maxTradeOffers) state.tradeOffers.shift();
    return {};
  }

  const index = state.tradeOffers.findIndex(({ id }) => id === action.offerId);
  const offer = state.tradeOffers[index];
  if (!offer || (offer.expiresAt !== undefined && now >= offer.expiresAt)) return false;
  const outgoing = playerId === offer.fromPlayerId;
  if (!outgoing && !isTradeRecipient(offer, playerId)) return false;
  if (action.reply === "decline") {
    if (offer.responses[playerId] === "declined") return false;
    if (!outgoing) offer.responses[playerId] = "declined";
    if (outgoing) state.tradeOffers.splice(index, 1);
    return {};
  }
  if (!open || offer.fromPlayerId !== activePlayerId) return false;

  if (action.reply === "accept") {
    if (outgoing || offer.responses[playerId] || !canCoverResources(hand, offer.receive)) return false;
    offer.responses[playerId] = "accepted";
    offer.expiresAt = now + tradeResponseMs;
    return {};
  }

  const partnerId = action.partnerId ?? offer.toPlayerId;
  if (!outgoing || !partnerId || offer.responses[partnerId] !== "accepted" || !isTradeRecipient(offer, partnerId)) return false;
  const from = hand;
  const to = state.hands[partnerId]?.resources;
  if (!to || !canCoverResources(from, offer.give) || !canCoverResources(to, offer.receive)) return false;

  for (const resource of resourceTypes) {
    const difference = (offer.receive[resource] ?? 0) - (offer.give[resource] ?? 0);
    if (difference === 0) continue;
    from[resource] = (from[resource] ?? 0) + difference;
    to[resource] = (to[resource] ?? 0) - difference;
  }
  state.tradeOffers.splice(index, 1);
  return { trade: { playerId, otherPlayerId: partnerId, give: offer.give, receive: offer.receive } };
}

export function applyTradeAction(state: MatchState, ownerId: string, action: TradeAction, now: number, revision: number, ready: boolean): false | CardEffects {
  const effects = applyTrade(state, ownerId, action, now, revision);
  if (!effects) return false;
  if (effects.trade) {
    resetDryStreak(state, effects.trade.playerId);
    if (effects.trade.otherPlayerId) resetDryStreak(state, effects.trade.otherPlayerId);
  }
  state.revision += 1;
  if (ready) startOrResumeTurn(state, now);
  return effects;
}

export function parseTradeAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "bankTrade" && "give" in command && "receive" in command) {
    if (validResourceCounts(command.give) && validResourceCounts(command.receive)) {
      return { type: "bankTrade", give: command.give, receive: command.receive };
    } else {
      const give = resourceTypes.find((resource) => resource === command.give);
      const receive = resourceTypes.find((resource) => resource === command.receive);
      if (!give || !receive) return;
      return { type: "bankTrade", give: { [give]: bankTradeRate }, receive: { [receive]: 1 } };
    }
  }
  if (command.type === "offerTrade" && !("toPlayerId" in command) &&
      "give" in command && "receive" in command && validResourceCounts(command.give) && validResourceCounts(command.receive)) {
    return { type: "offerTrade", give: command.give, receive: command.receive };
  }
  if (command.type === "replyTrade" && "offerId" in command && typeof command.offerId === "number" &&
      Number.isSafeInteger(command.offerId) && "reply" in command) {
    const reply = tradeReplies.find((candidate) => candidate === command.reply);
    if (!reply) return;
    const partnerId = "partnerId" in command ? command.partnerId : undefined;
    if (partnerId !== undefined && (reply !== "confirm" || typeof partnerId !== "string")) return;
    return { type: "replyTrade", offerId: command.offerId, reply, partnerId };
  }
}

export function hasTradeResponders(state: MatchState, offer: TradeOffer) {
  return state.players.some(({ id }) => isTradeRecipient(offer, id) && offer.responses[id] !== "declined");
}

function isTradeRecipient(offer: TradeOffer, playerId: string) {
  return offer.fromPlayerId !== playerId && (!offer.toPlayerId || offer.toPlayerId === playerId);
}

export function visibleTradeOffers(state: MatchState, playerId: string) {
  return state.tradeOffers.filter((offer) => offer.fromPlayerId === playerId ||
    (isTradeRecipient(offer, playerId) && offer.responses[playerId] !== "declined"));
}

export function tradeReplyTargetsFor(
  state: MatchState, playerId: string, ready: boolean, now: number, offers: TradeOffer[],
): TradeReplyTargets {
  if (state.winnerId || state.goldPhase) return {};
  const activePlayerId = state.players[state.activeSeat]?.id;
  const hand = state.hands[playerId].resources;
  const open = ready && tradingOpen(state, now);
  return Object.fromEntries(offers.map((offer) => {
    const replies: TradeReply[] = [];
    const confirmPlayerIds: string[] = [];
    if (offer.expiresAt !== undefined && now >= offer.expiresAt) return [offer.id, { replies, confirmPlayerIds }];
    replies.push("decline");
    if (open && offer.fromPlayerId === activePlayerId) {
      if (isTradeRecipient(offer, playerId) && !offer.responses[playerId] &&
          canCoverResources(hand, offer.receive)) replies.push("accept");
      if (offer.fromPlayerId === playerId && canCoverResources(hand, offer.give)) {
        for (const { id } of state.players) {
          if (offer.responses[id] === "accepted" && canCoverResources(state.hands[id].resources, offer.receive)) {
            confirmPlayerIds.push(id);
          }
        }
        if (confirmPlayerIds.length) replies.push("confirm");
      }
    }
    return [offer.id, { replies, confirmPlayerIds }];
  }));
}
