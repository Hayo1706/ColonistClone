import type {
  CardCounts, CardMovement, DevelopmentCard, ResourceCounts, ResourcePayout, ResourceTheft, ResourceTransfer, TradeMovement,
} from "../../../shared/match";

export type DiscardEffect = { rollId: number; players: Record<string, CardCounts>; automatic: boolean };
export type CardEffects = {
  gameStarted?: true;
  theft?: ResourceTheft;
  discard?: DiscardEffect;
  purchase?: { playerId: string; card: DevelopmentCard };
  trade?: Omit<TradeMovement, "type"> & { playerId: string };
  setupPayouts?: ResourcePayout[];
  discoveryPayouts?: ResourcePayout[];
  takeAllMovements?: ResourceTransfer[];
  takeTwo?: { playerId: string; cards: ResourceCounts };
  resourceChoicePayouts?: Record<string, ResourceCounts>;
};

export function cardMovementFor(effects: CardEffects | undefined, playerId: string): CardMovement | undefined {
  const purchase = effects?.purchase;
  if (purchase?.playerId === playerId) return { type: "purchase", card: purchase.card };

  const cards = effects?.discard?.players[playerId];
  if (cards && effects.discard) {
    return { type: "discard", cards, rollId: effects.discard.rollId, automatic: effects.discard.automatic };
  }
  const theft = effects?.theft;
  if (theft) {
    const { fromPlayerId, toPlayerId, resource } = theft;
    return {
      type: "theft", fromPlayerId, toPlayerId,
      resource: playerId === fromPlayerId || playerId === toPlayerId ? resource : undefined,
    };
  }
}

export function tradeMovementFor(trade: CardEffects["trade"], playerId: string): TradeMovement | undefined {
  if (!trade) return;
  if (trade.playerId === playerId) {
    return { type: "trade", otherPlayerId: trade.otherPlayerId, give: trade.give, receive: trade.receive };
  }
  if (trade.otherPlayerId === playerId) {
    return { type: "trade", otherPlayerId: trade.playerId, give: trade.receive, receive: trade.give };
  }
}

// Combine the effects of several transitions applied in one step. Lists join and per-player cards add up.
export function mergeCardEffects(first: CardEffects | undefined, next: CardEffects): CardEffects {
  if (!first) return next;
  const merged: CardEffects = { ...first, ...next };
  for (const key of ["setupPayouts", "discoveryPayouts", "takeAllMovements"] as const) {
    if (first[key] && next[key]) merged[key] = [...first[key], ...next[key]] as never;
  }
  if (first.resourceChoicePayouts && next.resourceChoicePayouts) {
    const payouts: Record<string, ResourceCounts> = { ...first.resourceChoicePayouts };
    for (const [playerId, cards] of Object.entries(next.resourceChoicePayouts)) {
      const total = { ...payouts[playerId] };
      for (const [resource, count] of Object.entries(cards) as [keyof ResourceCounts, number][]) {
        total[resource] = (total[resource] ?? 0) + count;
      }
      payouts[playerId] = total;
    }
    merged.resourceChoicePayouts = payouts;
  }
  return merged;
}
