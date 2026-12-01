import { defaultMapId } from "../../../shared/match";
import type { BoardLayout } from "./createBoard";
import { mapCatalog } from "./mapCatalog.generated.js";

export function findBoardLayout(id: string): BoardLayout | undefined {
  return mapCatalog.get(id);
}

export function getDefaultBoardLayout(): BoardLayout {
  const layout = findBoardLayout(defaultMapId);
  if (!layout) throw new Error(`Missing default map: ${defaultMapId}`);
  return layout;
}
