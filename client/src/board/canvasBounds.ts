import type { Board } from "../../../shared/board";
import { getBoardView, layoutCamera } from "./rendering/drawBoard";

/** The part of the viewport the board is fitted into at zoom 1. */
export type BoardFrame = { width: number; frameHeight: number; frameTop: number; pixelRatio: number };

/** Where the board canvas sits in the scene, and how many pixels it has. */
export type CanvasBounds = ReturnType<typeof getCanvasBounds>;

export function getCanvasBounds(board: Board, { width, frameHeight, frameTop, pixelRatio }: BoardFrame) {
  const { boardWidth, boardHeight } = getBoardView(board, width, frameHeight, layoutCamera);
  // Keep the canvas box on whole pixels. The browser snaps a fractional box before the scene
  // transform applies, so the tiles would drift against the pieces during a zoom.
  const left = Math.floor((width - boardWidth) / 2);
  const top = Math.floor(frameTop + (frameHeight - boardHeight) / 2);
  const right = Math.ceil((width + boardWidth) / 2);
  const bottom = Math.ceil(frameTop + (frameHeight + boardHeight) / 2);
  const boxWidth = right - left;
  const boxHeight = bottom - top;
  // Cap the backing store at 16k pixels a side and 32 million pixels (128 MB) in all.
  const resolution = Math.min(pixelRatio, 16_384 / Math.max(boxWidth, boxHeight),
    Math.sqrt(32_000_000 / (boxWidth * boxHeight)));
  const pixelsWide = Math.max(1, Math.round(boxWidth * resolution));
  const pixelsHigh = Math.max(1, Math.round(boxHeight * resolution));
  // Size the box to whole backing pixels. Otherwise a fractional display scale such as 125%
  // stretches the whole drawing by a fraction of a pixel and softens every edge.
  return { width: pixelsWide / resolution, height: pixelsHigh / resolution, left, top, pixelsWide, pixelsHigh };
}
