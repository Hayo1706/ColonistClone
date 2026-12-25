import { useLayoutEffect, useRef } from "react";
import type { Board } from "../../../shared/board";
import type { PortUpgrade } from "../../../shared/match";
import { drawBoard, layoutCamera, maxZoom } from "./rendering/drawBoard";
import type { TileSprites } from "./rendering/tileArtwork";
import type { BoardFrame, CanvasBounds } from "./canvasBounds";

/** The board drawn once at full size, with a half size copy that is shown while zoomed out. Shrinking the
    full size drawing much further than by half would make its fine lines look jagged. */
export function BoardCanvas({ board, frame, bounds, zoom, sprites, fontReady, portUpgrades, seafarers }: {
  board: Board;
  frame: BoardFrame;
  bounds: CanvasBounds;
  zoom: number;
  sprites: TileSprites;
  fontReady: boolean;
  portUpgrades?: readonly PortUpgrade[];
  seafarers: boolean;
}) {
  const fullRef = useRef<HTMLCanvasElement>(null);
  const halfRef = useRef<HTMLCanvasElement>(null);
  const { width, height, left, top, pixelsWide, pixelsHigh } = bounds;

  useLayoutEffect(() => {
    const full = fullRef.current?.getContext("2d");
    const half = halfRef.current?.getContext("2d");
    if (!full || !half) return;
    // Setting the size also clears the canvas.
    full.canvas.width = pixelsWide;
    full.canvas.height = pixelsHigh;
    full.imageSmoothingQuality = "high";
    full.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    full.translate(-left, frame.frameTop - top);
    drawBoard(full, board, frame.width, frame.frameHeight, sprites, layoutCamera, true, false, portUpgrades, seafarers);
    half.canvas.width = Math.ceil(pixelsWide / 2);
    half.canvas.height = Math.ceil(pixelsHigh / 2);
    half.imageSmoothingQuality = "high";
    half.drawImage(full.canvas, 0, 0, half.canvas.width, half.canvas.height);
  }, [board, fontReady, frame, height, left, pixelsHigh, pixelsWide, portUpgrades, seafarers, sprites, top, width]);

  const halfShown = zoom <= maxZoom / 2;
  const place = { width, height, left, top };
  return <>
    <canvas ref={fullRef} className="hex-board" aria-hidden="true"
      style={{ ...place, visibility: halfShown ? "hidden" : undefined }} />
    <canvas ref={halfRef} className="hex-board" aria-hidden="true"
      style={{ ...place, visibility: halfShown ? undefined : "hidden" }} />
  </>;
}
