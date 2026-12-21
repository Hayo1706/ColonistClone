import { createBoard } from "../../../../server/src/board/createBoard";
import { mapCatalog } from "../../../../server/src/board/mapPreviews.generated.js";

export const maps = Array.from(mapCatalog, ([id, layout]) => ({
  id, name: layout.name ?? id, description: layout.description, board: createBoard(layout),
}));

export function mapName(id: string) {
  return maps.find((map) => map.id === id)?.name ?? id;
}
