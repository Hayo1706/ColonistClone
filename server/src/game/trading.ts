import { consumeEffect } from "./playerEffects";
import type { MatchPolicy } from "./matchPolicy";
import { cardTypes } from "../../../shared/cards";
import {
  bankTradeRate, tradeReplies, type MatchAction, validResourceCounts, canCoverResources, maxTradeOffers,
  tradeResponseMs, type CardCounts, type TradeAction, type TradeOffer, type TradeReply, type TradeReplyTargets,
} from "../../../shared/match";
import { canAcceptTrade, canOfferTrade, canTradeWithBank, isTradeRecipient, isTradeResponder } from "../../../shared/trading";
import { rulesForPlayer } from "./playerRules";
import type { PortRules } from "./ports/portRules";
import { resourceBank } from "./resources/resourceBank";
import type { CardEffects } from "./cardEffects";
import { startOrResumeTurn, turnClockOpen, type MatchState } from "./turn/turns";
import { waitingForAnswer } from "./turn/pendingSteps";
import { activity, mention } from "./turn/activityLog";

export function tradingOpen(state: MatchState, now: number) {
  return !state.setup && !state.winnerId && !waitingForAnswer(state) && !state.roadBuildingRemaining &&
    turnClockOpen(state, now);
}

export function canOpenTradeOffer(state: MatchState, playerId: string) {
  return state.players.length > 1 &&
    state.tradeOffers.filter(({ fromPlayerId }) => fromPlayerId === playerId).length < maxTradeOffers;
}

// Answers for every player who does not hold all the cards an open offer asks for, so nobody waits on
// them. Runs again as hands change, and also turns down an offer a player accepted before losing the cards.
export function declineUncoveredTrades(state: MatchState) {
  for (const offer of state.tradeOffers) {
    for (const { id } of state.players) {
      if (isTradeResponder(offer, id) && !canCoverResources(state.hands[id]?.resources ?? {}, offer.receive)) {
        offer.responses[id] = "declined";
      }
    }
  }
}

function confirmablePartnerHand(
  state: MatchState, offer: TradeOffer, playerId: string, hand: CardCounts, partnerId: string,
) {
  if (offer.fromPlayerId !== playerId || !isTradeRecipient(offer, partnerId) ||
      offer.responses[partnerId] !== "accepted" || !canCoverResources(hand, offer.give)) return;
  const partnerHand = state.hands[partnerId]?.resources;
  if (partnerHand && canCoverResources(partnerHand, offer.receive)) return partnerHand;
}

function applyTrade(
  ports: PortRules, state: MatchState, playerId: string, action: TradeAction, now: number, revision: number,
): false | CardEffects {
  const hand = state.hands[playerId]?.resources;
  if (!hand || state.winnerId) return false;
  const open = tradingOpen(state, now);
  const activePlayerId = state.players[state.activeSeat]?.id;

  if (action.type === "bankTrade") {
    const { give, receive } = action;
    const { rates, effectForTrade } = rulesForPlayer(state, playerId).bankTerms(ports);
    if (!open || activePlayerId !== playerId || !canTradeWithBank(hand, give, receive, resourceBank(state), rates)) return false;
    const effect = effectForTrade?.(give, receive);
    if (effect && !consumeEffect(state, playerId, effect)) return false;

    for (const resource of cardTypes) {
      const difference = (receive[resource] ?? 0) - (give[resource] ?? 0);
      if (difference) hand[resource] = (hand[resource] ?? 0) + difference;
    }
    return { trade: { playerId, give, receive } };
  }

  if (action.type === "offerTrade") {
    const { give, receive } = action;
    if (!open || activePlayerId !== playerId || !canOpenTradeOffer(state, playerId) ||
        revision <= (state.lastTradeOfferRevision[playerId] ?? -1) ||
        !canOfferTrade(hand, give, receive)) return false;

    state.lastTradeOfferRevision[playerId] = revision;
    const offer: TradeOffer = {
      id: state.revision + 1, fromPlayerId: playerId, give, receive, responses: {}, expiresAt: now + tradeResponseMs,
    };
    state.tradeOffers.push(offer);
    declineUncoveredTrades(state);
    if (!hasTradeResponders(state, offer)) activity(state)`Nobody could take ${mention(playerId)}'s trade offer.`;
    return {};
  }

  const index = state.tradeOffers.findIndex(({ id }) => id === action.offerId);
  const offer = state.tradeOffers[index];
  if (!offer || (now >= offer.expiresAt)) return false;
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
    if (!canAcceptTrade(offer, playerId, hand)) return false;
    offer.responses[playerId] = "accepted";
    offer.expiresAt = now + tradeResponseMs;
    return {};
  }

  const partnerId = action.partnerId ?? offer.toPlayerId;
  if (!partnerId) return false;
  const partnerHand = confirmablePartnerHand(state, offer, playerId, hand, partnerId);
  if (!partnerHand) return false;

  for (const resource of cardTypes) {
    const difference = (offer.receive[resource] ?? 0) - (offer.give[resource] ?? 0);
    if (difference === 0) continue;
    hand[resource] = (hand[resource] ?? 0) + difference;
    partnerHand[resource] = (partnerHand[resource] ?? 0) - difference;
  }
  state.tradeOffers.splice(index, 1);
  return { trade: { playerId, otherPlayerId: partnerId, give: offer.give, receive: offer.receive } };
}

export function applyTradeAction(policy: MatchPolicy, state: MatchState, ownerId: string, action: TradeAction, now: number, revision: number, ready: boolean): false | CardEffects {
  const effects = applyTrade(policy.ports, state, ownerId, action, now, revision);
  if (!effects) return false;
  if (effects.trade) {
    policy.receivedResources(state, effects.trade.playerId);
    if (effects.trade.otherPlayerId) policy.receivedResources(state, effects.trade.otherPlayerId);
  }
  state.revision += 1;
  if (ready) startOrResumeTurn(policy, state, now);
  return effects;
}

export function parseTradeAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "bankTrade" && "give" in command && "receive" in command) {
    if (validResourceCounts(command.give) && validResourceCounts(command.receive)) {
      return { type: "bankTrade", give: command.give, receive: command.receive };
    } else {
      const give = cardTypes.find((resource) => resource === command.give);
      const receive = cardTypes.find((resource) => resource === command.receive);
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

// The most of each resource any one other player holds. An offer asking for more than this cannot be
// taken by anyone, so the trade menu disables it.
export function tradeLimitsFor(state: MatchState, playerId: string): CardCounts {
  const limits: CardCounts = {};
  for (const { id } of state.players) {
    if (id === playerId) continue;
    const hand = state.hands[id]?.resources ?? {};
    for (const resource of cardTypes) limits[resource] = Math.max(limits[resource] ?? 0, hand[resource] ?? 0);
  }
  return limits;
}

export function hasTradeResponders(state: MatchState, offer: TradeOffer) {
  return state.players.some(({ id }) => isTradeResponder(offer, id));
}

export function visibleTradeOffers(state: MatchState, playerId: string) {
  return state.tradeOffers.filter((offer) => offer.fromPlayerId === playerId ||
    isTradeRecipient(offer, playerId));
}

export function tradeReplyTargetsFor(
  state: MatchState, playerId: string, ready: boolean, now: number, offers: TradeOffer[],
): TradeReplyTargets {
  if (state.winnerId || state.resourceChoicePhase || state.modeChoices?.length) return {};
  const activePlayerId = state.players[state.activeSeat]?.id;
  const hand = state.hands[playerId].resources;
  const open = ready && tradingOpen(state, now);
  return Object.fromEntries(offers.map((offer) => {
    const replies: TradeReply[] = [];
    const confirmPlayerIds: string[] = [];
    if (now >= offer.expiresAt) return [offer.id, { replies, confirmPlayerIds }];
    if (offer.fromPlayerId === playerId || isTradeResponder(offer, playerId)) replies.push("decline");
    if (open && offer.fromPlayerId === activePlayerId) {
      if (canAcceptTrade(offer, playerId, hand)) replies.push("accept");
      if (offer.fromPlayerId === playerId) {
        for (const { id } of state.players) {
          if (confirmablePartnerHand(state, offer, playerId, hand, id)) {
            confirmPlayerIds.push(id);
          }
        }
        if (confirmPlayerIds.length) replies.push("confirm");
      }
    }
    return [offer.id, { replies, confirmPlayerIds }];
  }));
}
