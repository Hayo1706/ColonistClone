import type { CornerPiece } from "../../../shared/match";
import type { MatchState } from "./turn/turns";

// Every piece that stands on a corner. Another player's piece closes the corner to roads, ships, and
// Longest Road, and any piece closes it to new buildings. The distance between buildings, production, and
// ports only look at state.buildings. A mode whose pieces stand on corners adds them here.
export function cornerPieces(state: MatchState): readonly CornerPiece[] {
  return state.buildings;
}
