import type {
  CardMovement, DevelopmentCard, ResourceCounts, ResourcePayout, ResourceTheft, ResourceTransfer, TradeMovement,
} from "../../../shared/match";

export type DiscardEffect = { rollId: number; players: Record<string, ResourceCounts>; automatic: boolean };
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
