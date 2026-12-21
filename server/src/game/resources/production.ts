import { rulesForPlayer } from "../playerRules";
import { resources, tileMatchesRoll, type BoardTile, type Resource } from "../../../../shared/board";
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
    payouts.push({ tile: { q, r }, playerId, count: 1 });
    policy.receivedResources(state, playerId);
  }
  return payouts;
}

export function distributeResources(state: MatchState, total: number) {
  return productionPayouts(state, total).map(({ resource, ...payout }) => {
    const hand = state.hands[payout.playerId].resources;
    hand[resource] = (hand[resource] ?? 0) + payout.count;
    return payout;
  });
}

export function productionPayouts(state: MatchState, total: number) {
  const payouts: (ResourcePayout & { resource: Resource })[] = [];
  const claims = new Map<Resource, ResourcePayout[]>();
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  for (const tile of state.board.tiles) {
    if (!tileMatchesRoll(tile, total, state.robber) || !(tile.terrain in resources)) continue;
    const resource = tile.terrain as Resource;
    for (const { id } of tileVertices(tile)) {
      const building = buildings.get(id);
      if (!building) continue;
      const batch = claims.get(resource) ?? [];
      batch.push({ tile: { q: tile.q, r: tile.r }, playerId: building.ownerId,
        count: rulesForPlayer(state, building.ownerId).production({ building, tile }) });
      claims.set(resource, batch);
    }
  }
  const bank = resourceBank(state);
  for (const [resource, batch] of claims) {
    let remaining = bank[resource];
    const owed = batch.reduce((sum, { count }) => sum + count, 0);
    // A shortage cannot favor one player over another.
    if (owed > remaining && new Set(batch.map(({ playerId }) => playerId)).size > 1) continue;
    for (const claim of batch) {
      if (remaining === 0) break;
      const count = Math.min(remaining, claim.count);
      remaining -= count;
      payouts.push({ ...claim, count, resource });
    }
  }
  return payouts;
}
