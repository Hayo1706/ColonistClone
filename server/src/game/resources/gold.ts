import { rulesForPlayer } from "../playerRules";
import { tileMatchesRoll } from "../../../../shared/board";
import { tileVertices } from "../../../../shared/boardGraph";
import type { ResourceChoicePhase } from "./resourceChoice";
import type { MatchState } from "../turn/turns";

export function goldRollClaims(state: MatchState, total: number) {
  const claims: ResourceChoicePhase["claims"] = {};
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  for (const tile of state.board.tiles) {
    if (tile.terrain !== "gold" || !tileMatchesRoll(tile, total, state.robber)) continue;
    for (const { id } of tileVertices(tile)) {
      const building = buildings.get(id);
      if (!building) continue;
      const count = rulesForPlayer(state, building.ownerId).production({ building, tile });
      claims[building.ownerId] = (claims[building.ownerId] ?? 0) + count;
    }
  }
  return claims;
}
