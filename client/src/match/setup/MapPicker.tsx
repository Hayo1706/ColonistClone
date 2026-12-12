import { useEffect, useRef } from "react";
import type { Board } from "../../../../shared/board";
import { createBoard } from "../../../../server/src/board/createBoard";
import { mapCatalog } from "../../../../server/src/board/mapPreviews.generated.js";
import { drawBoard, initialCamera } from "../../board/rendering/drawBoard";
import { loadTileSprites } from "../../board/rendering/tileArtwork";

const maps = Array.from(mapCatalog, ([id, layout]) => ({
  id, name: layout.name ?? id, board: createBoard(layout),
}));

function MapImage({ board }: { board: Board }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const { width, height } = element;
    let active = true;
    void loadTileSprites().then((sprites) => {
      if (!active) return;
      drawBoard(context, board, width, height, sprites, undefined, initialCamera, false);
    });
    return () => { active = false; };
  }, [board]);
  return <canvas ref={canvas} width={320} height={200} aria-hidden="true" />;
}

export function MapPicker({ mapIds, selected, select }: {
  mapIds: readonly string[];
  selected: string;
  select: (id: string) => void;
}) {
  return (
    <fieldset className="map-picker">
      <legend>Map</legend>
      <div className="map-picker-track">
        {maps.filter(({ id }) => mapIds.includes(id)).map(({ id, name, board }) => (
          <label key={id}>
            <input type="radio" name="map" value={id} checked={id === selected}
              onChange={() => select(id)} />
            <MapImage board={board} />
            <span>{name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
