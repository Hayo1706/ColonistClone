import { useEffect, useRef } from "react";
import type { Board } from "../../../../shared/board";
import { createBoard } from "../../../../server/src/board/createBoard";
import { mapCatalog } from "../../../../server/src/board/mapPreviews.generated.js";
import { drawBoard, initialCamera } from "../../board/rendering/drawBoard";
import { loadTileSprites } from "../../board/rendering/tileArtwork";

const maps = Array.from(mapCatalog, ([id, layout]) => ({
  id, name: layout.name ?? id, description: layout.description, board: createBoard(layout),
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
      drawBoard(context, board, width, height, sprites, initialCamera, false);
    });
    return () => { active = false; };
  }, [board]);
  return <canvas ref={canvas} width={320} height={320} aria-hidden="true" />;
}

export function ClassicMapPreview() {
  const map = maps.find(({ id }) => id === "classic");
  return map ? <MapImage board={map.board} /> : null;
}

export function MapPicker({ mapIds, selected, select }: {
  mapIds: readonly string[];
  selected: string;
  select: (id: string) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = track.current;
    if (!strip) return;
    const scrollMaps = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
      const previous = strip.scrollLeft;
      strip.scrollLeft += event.deltaY * unit;
      if (strip.scrollLeft !== previous) event.preventDefault();
    };
    strip.addEventListener("wheel", scrollMaps, { passive: false });
    return () => strip.removeEventListener("wheel", scrollMaps);
  }, []);

  const choices = maps.filter(({ id }) => mapIds.includes(id));
  const current = choices.find(({ id }) => id === selected);
  return (
    <fieldset className="new-game-settings map-picker">
      <legend>Maps</legend>
      <div ref={track} className="map-picker-track" tabIndex={0} role="group" aria-label="Map choices">
        {choices.map(({ id, name, board }) => (
          <label key={id}>
            <input type="radio" name="map" value={id} checked={id === selected}
              aria-label={name}
              onChange={() => select(id)} />
            <MapImage board={board} />
          </label>
        ))}
      </div>
      {current && <p className="map-picker-description" aria-live="polite">
        <strong>{current.name}</strong>{current.description && <span>{current.description}</span>}
      </p>}
    </fieldset>
  );
}
