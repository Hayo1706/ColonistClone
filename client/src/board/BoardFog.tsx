import { memo, useLayoutEffect, useRef, useState } from "react";
import type { BoardTile } from "../../../shared/board";
import { drawFog } from "./rendering/drawBoard";
import { hexCenter } from "./rendering/hexGeometry";

const spriteSize = 320;
const cloudRadius = 1.55;

export const BoardFog = memo(function BoardFog({ tile, scale, originX, originY }: {
  tile: BoardTile;
  scale: number;
  originX: number;
  originY: number;
}) {
  const { q, r, fogged } = tile;
  const [present, setPresent] = useState(!!fogged);
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = !!fogged || present;

  useLayoutEffect(() => {
    if (fogged) setPresent(true);
  }, [fogged]);

  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !visible) return;
    const scale = spriteSize / (cloudRadius * 2);
    context.setTransform(scale, 0, 0, scale, spriteSize / 2, spriteSize / 2);
    drawFog(context, 0, 0, { q, r });
  }, [q, r, visible]);

  if (!visible) return null;
  const center = hexCenter(tile);
  return (
    <div className="board-fog" data-revealed={!fogged} aria-hidden="true"
      style={{
        left: originX + center.x * scale,
        top: originY + center.y * scale,
        width: cloudRadius * 2 * scale,
      }}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && !fogged) setPresent(false);
      }}>
      <canvas ref={canvas} width={spriteSize} height={spriteSize} />
    </div>
  );
});
