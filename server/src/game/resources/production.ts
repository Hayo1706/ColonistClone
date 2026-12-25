import { rulesForPlayer } from "../playerRules";
import { tileMatchesRoll, type BoardTile } from "../../../../shared/board";
import { isResource, type Card } from "../../../../shared/cards";
import { tileVertices } from "../../../../shared/boardGraph";
import type { ResourcePayout } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";
import { resourceBank } from "./resourceBank";
import type { MatchPolicy } from "../matchPolicy";

export function grantStartingResources(policy: MatchPolicy, state: MatchState, playerId: string, vertex: string): ResourcePayout[] {
  return grantTileResources(policy, state, playerId, state.board.tiles.filter(
    (tile) => !tile.fogged && tileVertices(tile).some(({ id }) => id === vertex),
  ));
}

export function grantTileResources(policy: MatchPolicy, state: MatchState, playerId: string, tiles: BoardTile[]): ResourcePayout[] {
  const bank = resourceBank(state);
  const hand = state.hands[playerId].resources;
  const payouts: ResourcePayout[] = [];
  for (const tile of tiles) {
    const { q, r, terrain } = tile;
    if (terrain === "desert" || terrain === "gold" || bank[terrain] === 0) continue;
    hand[terrain] = (hand[terrain] ?? 0) + 1;
    bank[terrain] -= 1;
    payouts.push({ tile: { q, r }, playerId, card: terrain, count: 1 });
    policy.receivedResources(state, playerId);
  }
  return payouts;
}

export function distributeResources(state: MatchState, total: number) {
  return productionPayouts(state, total).map((payout) => {
    const hand = state.hands[payout.playerId].resources;
    hand[payout.card] = (hand[payout.card] ?? 0) + payout.count;
    return payout;
  });
}

export function productionPayouts(state: MatchState, total: number) {
  const payouts: ResourcePayout[] = [];
  const claims = new Map<Card, ResourcePayout[]>();
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  for (const tile of state.board.tiles) {
    if (!tileMatchesRoll(tile, total, state.robber) || !isResource(tile.terrain)) continue;
    const resource = tile.terrain;
    for (const { id } of tileVertices(tile)) {
      const building = buildings.get(id);
      if (!building) continue;
      const produced = rulesForPlayer(state, building.ownerId).producedCards({ building, tile, resource });
      for (const { card, count } of produced) {
        const batch = claims.get(card) ?? [];
        batch.push({ tile: { q: tile.q, r: tile.r }, playerId: building.ownerId, card, count });
        claims.set(card, batch);
      }
    }
  }
  const bank = resourceBank(state);
  for (const [card, batch] of claims) {
    let remaining = bank[card];
    const owed = batch.reduce((sum, { count }) => sum + count, 0);
    // A shortage cannot favor one player over another.
    if (owed > remaining && new Set(batch.map(({ playerId }) => playerId)).size > 1) continue;
    for (const claim of batch) {
      if (remaining === 0) break;
      const count = Math.min(remaining, claim.count);
      remaining -= count;
      payouts.push({ ...claim, count });
    }
  }
  return payouts;
}
