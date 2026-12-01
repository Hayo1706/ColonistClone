import { useEffect, useRef } from "react";
import type { Board } from "../../../shared/board";
import { defaultMapId } from "../../../shared/match";
import { createBoard } from "../../../server/src/board/createBoard";
import { mapCatalog } from "../../../server/src/board/mapPreviews.generated.js";
import { drawBoard, initialCamera } from "../board/drawBoard";
import { loadTileSprites } from "../board/tileArtwork";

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

export function MapPicker({ selected, select }: { selected?: string; select: (id: string) => void }) {
  const current = maps.some(({ id }) => id === selected) ? selected : defaultMapId;
  return (
    <fieldset className="map-picker">
      <legend>Map</legend>
      {maps.map(({ id, name, board }) => (
        <label key={id}>
          <input type="radio" name="map" value={id} checked={id === current}
            onChange={() => select(id)} />
          <MapImage board={board} />
          <span>{name}</span>
        </label>
      ))}
    </fieldset>
  );
}
