import { buildingsAround, isSeaPosition, seaGeometry, shipsAround } from "../../../../shared/seafarers";
import { samePosition, type BoardPosition } from "../../../../shared/board";
import type { MatchState } from "../turn/turns";

// Sea hexes the pirate may move to, away from the ships and coastal buildings of players the friendly
// robber protects.
export function pirateTargets(state: MatchState, protectedPlayers: ReadonlySet<string>): BoardPosition[] {
  if (state.pirate === undefined) return [];
  return seaGeometry(state.board).sea.filter((position) => !samePosition(position, state.pirate ?? null) &&
    ![...pirateNeighbors(state, position)].some((id) => protectedPlayers.has(id)));
}

export function isPirateTarget(state: MatchState, position: BoardPosition) {
  return state.pirate !== undefined && isSeaPosition(state.board, position);
}

// The players the pirate can rob, like the robber: owners of the ships on its hex's sides and of the
// settlements and cities on its corners.
export function pirateNeighbors(state: MatchState, position: BoardPosition) {
  return new Set([...shipsAround(state.ships ?? [], position), ...buildingsAround(state.buildings, position)]
    .map(({ ownerId }) => ownerId));
}
