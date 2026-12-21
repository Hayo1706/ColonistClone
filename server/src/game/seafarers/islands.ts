import { islandAt } from "../../../../shared/seafarers";
import { seafarersEnabled } from "./seafarersMatch";
import type { MatchState } from "../turn/turns";

// Seafarers starting settlements go on the map's starting islands, or the main island, 0, when it
// names none. Other islands are reached by ship.
export function mayStartAt(state: MatchState, vertex: string) {
  if (!seafarersEnabled(state.settings)) return true;
  const island = islandAt(state.board, vertex);
  return island !== undefined && (state.board.startIslands ?? [0]).includes(island);
}

// Setup settlements mark a player's home islands, which never award the island bonus.
export function recordHomeIsland(state: MatchState, playerId: string, vertex: string) {
  const island = islandAt(state.board, vertex);
  if (island === undefined || !state.homeIslands) return;
  const home = state.homeIslands[playerId] ??= [];
  if (!home.includes(island)) home.push(island);
}

// Each island away from home pays its bonus once, for the player's first building there. Returns
// that building's vertex with the points it earned. Buildings are never removed, so the bonus
// follows from the board.
export function islandBonusSites(state: MatchState, playerId?: string) {
  const sites: Record<string, number> = {};
  const islands = state.board.islands;
  if (!islands) return sites;
  const paid = new Set<string>();
  for (const { ownerId, vertex } of state.buildings) {
    if (playerId !== undefined && ownerId !== playerId) continue;
    const id = islandAt(state.board, vertex);
    const bonusPoints = islands.find((island) => island.id === id)?.bonusPoints ?? 0;
    if (id === undefined || !bonusPoints || state.homeIslands?.[ownerId]?.includes(id)) continue;
    if (paid.has(`${ownerId}:${id}`)) continue;
    paid.add(`${ownerId}:${id}`);
    sites[vertex] = bonusPoints;
  }
  return sites;
}

export function islandBonusPoints(state: MatchState, playerId: string) {
  return Object.values(islandBonusSites(state, playerId)).reduce((total, points) => total + points, 0);
}
