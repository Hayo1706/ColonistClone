import { isSeaPosition, seaGeometry, shipsAround } from "../../../../shared/seafarers";
import { samePosition, type BoardPosition } from "../../../../shared/board";
import type { MatchState } from "../turn/turns";

// Sea hexes the pirate may move to, away from the ships of players the friendly robber protects.
export function pirateTargets(state: MatchState, protectedPlayers: ReadonlySet<string>): BoardPosition[] {
  if (state.pirate === undefined) return [];
  const protectedShips = (state.ships ?? []).filter(({ ownerId }) => protectedPlayers.has(ownerId));
  return seaGeometry(state.board).sea.filter((position) => !samePosition(position, state.pirate ?? null) &&
    !shipsAround(protectedShips, position).length);
}

export function isPirateTarget(state: MatchState, position: BoardPosition) {
  return state.pirate !== undefined && isSeaPosition(state.board, position);
}

// The owners of the ships around the pirate's new hex.
export function pirateNeighbors(state: MatchState, position: BoardPosition) {
  return new Set(shipsAround(state.ships ?? [], position).map(({ ownerId }) => ownerId));
}
