import { useEffect, useRef } from "react";
import type { Board } from "../../../../shared/board";
import { maps } from "./mapChoices";
import { orderForPlayerCount } from "./setupSettings";
import { useReorderMotion } from "./useReorderMotion";
import { drawBoard, initialCamera } from "../../board/rendering/drawBoard";
import { loadTileSprites } from "../../board/rendering/tileArtwork";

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

export function MapPicker({ id: sectionId, mapIds, playerCount, selected, select }: {
  id?: string;
  mapIds: readonly string[];
  playerCount: number;
  selected: string;
  select: (id: string) => void;
}) {
  const track = useReorderMotion();
  const availableMaps = maps.filter(({ id }) => mapIds.includes(id));
  const choices = orderForPlayerCount(availableMaps, playerCount, ({ id }) => id === "little-cove");
  const current = choices.find(({ id }) => id === selected);
  return (
    <fieldset id={sectionId} className="new-game-settings map-picker">
      <legend>Maps</legend>
      <div ref={track} className="map-picker-track" tabIndex={0} role="group" aria-label="Map choices">
        {choices.map(({ id, name, board }) => (
          <label key={id}>
            <input type="radio" name="map" value={id} checked={id === selected}
              aria-label={name}
              onChange={() => select(id)} />
            <MapImage board={board} />
            <span className="map-picker-name">{name}</span>
          </label>
        ))}
      </div>
      {current?.description && <p className="map-picker-description" aria-live="polite">{current.description}</p>}
    </fieldset>
  );
}
