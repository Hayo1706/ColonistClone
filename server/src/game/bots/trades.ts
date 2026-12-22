import { resourceTypes, type Resource } from "../../../../shared/board";
import { resourceCount, type ResourceCounts, type TradeOffer } from "../../../../shared/match";
import { canAcceptTrade, canOfferTrade, canTradeWithBank, isTradeResponder } from "../../../../shared/trading";
import { canOpenTradeOffer } from "../trading";
import { bestBy, cardTotal, missingCards, type BotContext } from "./botContext";
import { cardsToCollect, bankRate, type BotAction } from "./plans";
import type { wantsFor } from "./cards";

type Wants = ReturnType<typeof wantsFor>;

// A bank or harbor trade that brings the bot closer to paying cost, spending only cards that neither cost
// nor keep uses. With complete set, only a trade that leaves the cost payable (now or after more trades)
// is offered.
export function bankTradeToward(ctx: BotContext, cost: ResourceCounts, complete: boolean, keep = cost): BotAction | undefined {
  const { hand, bank } = ctx;
  const { rates } = ctx.rules.bankTerms(ctx.policy.ports);
  const needed = resourceTypes.filter((type) => (hand[type] ?? 0) < (cost[type] ?? 0) && bank[type] > 0);
  const trades = needed.flatMap((receiveType) => resourceTypes.flatMap((giveType) => rates[giveType].flatMap((rate) => {
    const spare = (hand[giveType] ?? 0) - Math.max(cost[giveType] ?? 0, keep[giveType] ?? 0);
    if (giveType === receiveType || spare < rate.give || bank[receiveType] < rate.receive) return [];
    const give = { [giveType]: rate.give };
    const receive = { [receiveType]: rate.receive };
    if (!canTradeWithBank(hand, give, receive, bank, rates)) return [];
    const after: ResourceCounts = { ...hand, [giveType]: (hand[giveType] ?? 0) - rate.give,
      [receiveType]: (hand[receiveType] ?? 0) + rate.receive };
    if (complete && cardsToCollect(ctx, cost, after) > 0) return [];
    // Prefer cheap rates and giving away the resource the bot has most of and needs least.
    const value = rate.receive / rate.give * 10 + spare * 0.3 - ctx.scarcity[giveType] * ctx.need[giveType];
    return [{ give, receive, value }];
  })));
  const trade = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } }, trades, ({ value }) => value);
  return trade && { type: "bankTrade", give: trade.give, receive: trade.receive };
}

// When the hand is over the discard limit, a trade that shrinks it into something useful.
export function bankTradeDown(ctx: BotContext, wants: Wants): BotAction | undefined {
  const { hand, bank } = ctx;
  const { rates } = ctx.rules.bankTerms(ctx.policy.ports);
  const giveType = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } },
    resourceTypes.filter((type) => (hand[type] ?? 0) - (wants.now[type] ?? 0) >= bankRate(ctx, type)),
    (type) => (hand[type] ?? 0) - (wants.goal[type] ?? 0));
  if (!giveType) return;
  const rate = [...rates[giveType]].sort((a, b) => a.give / a.receive - b.give / b.receive)
    .find(({ give }) => (hand[giveType] ?? 0) >= give);
  if (!rate || rate.receive >= rate.give) return;
  const receiveType = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } },
    resourceTypes.filter((type) => type !== giveType && bank[type] >= rate.receive),
    (type) => Math.max(0, (wants.goal[type] ?? 0) - (hand[type] ?? 0)) * 3 + ctx.scarcity[type] - (hand[type] ?? 0) * 0.3);
  if (!receiveType) return;
  const give = { [giveType]: rate.give };
  const receive = { [receiveType]: rate.receive };
  return canTradeWithBank(hand, give, receive, bank, rates) ? { type: "bankTrade", give, receive } : undefined;
}

// What one card of a resource is worth to the bot, given how many it would hold before this card.
function cardWorth(ctx: BotContext, wants: Wants, type: Resource, held: number) {
  if (held < (wants.now[type] ?? 0)) return 3;
  if (held < (wants.goal[type] ?? 0)) return 2.2;
  if (held < (wants.next[type] ?? 0)) return 1.4;
  return 0.4 + ctx.scarcity[type] * 0.25;
}

function tradeGain(ctx: BotContext, wants: Wants, give: ResourceCounts, receive: ResourceCounts) {
  let gain = 0;
  const held: ResourceCounts = { ...ctx.hand };
  for (const type of resourceTypes) {
    for (let i = 0; i < (give[type] ?? 0); i += 1) {
      held[type] = (held[type] ?? 0) - 1;
      gain -= cardWorth(ctx, wants, type, held[type]!);
    }
  }
  for (const type of resourceTypes) {
    for (let i = 0; i < (receive[type] ?? 0); i += 1) {
      gain += cardWorth(ctx, wants, type, held[type] ?? 0);
      held[type] = (held[type] ?? 0) + 1;
    }
  }
  return gain;
}

function nearWin(ctx: BotContext, playerId: string) {
  return ctx.pointsOf(playerId) >= ctx.state.settings.winningPoints - 2;
}

// Whether the bot takes another player's offer. The offer's give is what the bot would receive.
export function acceptsOffer(ctx: BotContext, wants: Wants, offer: TradeOffer) {
  if (!ctx.profile.tradesWithPlayers || !canAcceptTrade(offer, ctx.playerId, ctx.hand) || nearWin(ctx, offer.fromPlayerId)) return false;
  return tradeGain(ctx, wants, offer.receive, offer.give) > ctx.weights.acceptTrade;
}

// At most one offer in a turn, and only in some rounds: a spare card for one the next move still needs.
export function tradeOffer(ctx: BotContext, wants: Wants): BotAction | undefined {
  const { state, playerId, hand } = ctx;
  if (!ctx.profile.offersTrades || !canOpenTradeOffer(state, playerId) ||
      (state.lastTradeOfferRevision[playerId] ?? -1) >= state.turnStartRevision) return;
  // Offers are occasional, so players are not asked every round.
  const round = Math.floor(state.turn / Math.max(1, state.seatCount));
  if (round % ctx.profile.offersTrades !== 0) return;
  // Only a card that completes the next move is worth holding up the table for.
  if (missingCards(hand, wants.now) !== 1) return;
  const others = state.players.filter(({ id }) => id !== playerId && !nearWin(ctx, id) &&
    resourceCount(state.hands[id].resources) > 0);
  if (!others.length) return;
  const receiveType = resourceTypes.find((type) => (hand[type] ?? 0) < (wants.now[type] ?? 0));
  const giveType = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } },
    resourceTypes.filter((type) => type !== receiveType && (hand[type] ?? 0) > Math.max(wants.now[type] ?? 0, wants.goal[type] ?? 0)),
    (type) => (hand[type] ?? 0) - (wants.goal[type] ?? 0) - ctx.scarcity[type] * 0.5);
  if (!receiveType || !giveType) return;
  const spare = (hand[giveType] ?? 0) - (wants.goal[giveType] ?? 0);
  const give = { [giveType]: spare >= 3 ? 2 : 1 };
  const receive = { [receiveType]: 1 };
  return canOfferTrade(hand, give, receive) ? { type: "offerTrade", give, receive } : undefined;
}

// Seconds a bot leaves its offer open for slower players before withdrawing it.
const offerPatienceMs = 8_000;

// Settles the bot's own open offers: confirm the best partner who accepted, wait a little for the rest,
// and withdraw offers nobody will take.
export function settleOwnOffers(ctx: BotContext, now: number, tradeResponseMs: number) {
  const { state, playerId, hand } = ctx;
  for (const offer of state.tradeOffers) {
    if (offer.fromPlayerId !== playerId) continue;
    const partners = state.players.filter(({ id }) => offer.responses[id] === "accepted" &&
      cardTotal(offer.receive) > 0 && resourceTypes.every((type) => (state.hands[id].resources[type] ?? 0) >= (offer.receive[type] ?? 0)));
    const coverable = resourceTypes.every((type) => (hand[type] ?? 0) >= (offer.give[type] ?? 0));
    const partner = coverable ? bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } }, partners,
      ({ id }) => -ctx.pointsOf(id)) : undefined;
    if (partner) return { action: { type: "replyTrade", offerId: offer.id, reply: "confirm", partnerId: partner.id } as const };
    const withdraw = { type: "replyTrade", offerId: offer.id, reply: "decline" } as const;
    const waiting = coverable && state.players.some(({ id }) => isTradeResponder(offer, id) && !offer.responses[id]);
    if (!waiting) return { action: withdraw };
    const openedAt = (offer.expiresAt ?? now) - tradeResponseMs;
    return { action: withdraw, waitUntil: Math.max(now, openedAt + offerPatienceMs) };
  }
}
