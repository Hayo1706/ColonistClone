import { diceCombinations, productionNumbers } from "../../../shared/board";
import type { PlayerStatistics } from "../../../shared/match";
import type { CardEffects } from "./cardEffects";
import { productionPayouts } from "./resources/production";
import type { MatchState } from "./turn/turns";

function playerStatistics(state: NonNullable<MatchState["statistics"]>, id: string): PlayerStatistics {
  return state.players[id] ??= {
    trades: 0, cardsSent: 0, cardsReceived: 0, bankTrades: 0,
    produced: 0, expectedProductionWeight: 0, developmentPurchases: 0,
  };
}

export function recordActionStatistics(state: MatchState, { trade, purchase }: CardEffects) {
  const statistics = state.statistics;
  if (!statistics) return;
  if (purchase) playerStatistics(statistics, purchase.playerId).developmentPurchases += 1;
  if (!trade) return;

  const player = playerStatistics(statistics, trade.playerId);
  if (!trade.otherPlayerId) {
    player.bankTrades += 1;
    return;
  }

  const partner = playerStatistics(statistics, trade.otherPlayerId);
  const sent = Object.values(trade.give).reduce((sum, count) => sum + count, 0);
  const received = Object.values(trade.receive).reduce((sum, count) => sum + count, 0);
  player.trades += 1;
  partner.trades += 1;
  player.cardsSent += sent;
  partner.cardsReceived += sent;
  player.cardsReceived += received;
  partner.cardsSent += received;
}

export function recordTurnTime(state: MatchState, now: number) {
  const totals = state.statistics?.turnTimeMs;
  const player = state.players[state.activeSeat];
  if (!totals || !player || state.activeSeatSince === undefined) return;
  totals[player.id] = (totals[player.id] ?? 0) + Math.max(0, now - state.activeSeatSince);
  state.activeSeatSince = now;
}

export function recordRollStatistics(state: MatchState, actualTotal: number) {
  const statistics = state.statistics;
  if (!statistics) return;
  for (const total of productionNumbers) {
    const weight = diceCombinations(total);
    for (const { playerId, count } of productionPayouts(state, total)) {
      const player = playerStatistics(statistics, playerId);
      player.expectedProductionWeight += count * weight;
      if (total === actualTotal) player.produced += count;
    }
  }
}

