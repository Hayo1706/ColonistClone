import { useLayoutEffect, useRef } from "react";
import { sharpSprite } from "../rendering/tileArtwork";
import type { PieceImages } from "./pieceImages";

/** The screen's pixel ratio, and the top left corner of the board canvas in piece coordinates. */
export type PieceDrawing = { pixelRatio: number; left: number; top: number };

const images = new Map<string, HTMLImageElement>();

function pieceImage(url: string) {
  let image = images.get(url);
  if (!image) {
    image = new Image();
    image.src = url;
    images.set(url, image);
  }
  return image;
}

function ready(image: HTMLImageElement) {
  return image.complete && image.naturalWidth > 0;
}

function drawPiece(canvas: HTMLCanvasElement, pixels: number, color: string, shape: HTMLImageElement, shading: HTMLImageElement) {
  const context = canvas.getContext("2d");
  if (!context) return;
  // Setting the size also clears the canvas.
  canvas.width = pixels;
  canvas.height = pixels;
  context.imageSmoothingQuality = "high";
  context.fillStyle = color;
  context.fillRect(0, 0, pixels, pixels);
  context.globalCompositeOperation = "destination-in";
  context.drawImage(sharpSprite(shape, pixels), 0, 0, pixels, pixels);
  context.globalCompositeOperation = "source-over";
  context.drawImage(sharpSprite(shading, pixels), 0, 0, pixels, pixels);
}

/** A house or ship on the board. It is a canvas so that it scales with the board canvas during a zoom. Phones
    repaint CSS images a moment later, which makes the pieces flicker. */
export function BoardPieceArt({ images: { shape, shading }, color, left, top, size, drawing }: {
  images: PieceImages; color: string; left: number; top: number; size: number; drawing: PieceDrawing;
}) {
  const { pixelRatio } = drawing;
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = Math.max(1, Math.round(size * pixelRatio));

  useLayoutEffect(() => {
    let active = true;
    const art = [pieceImage(shape), pieceImage(shading)] as const;
    const draw = () => {
      if (active && canvas.current) drawPiece(canvas.current, pixels, color, ...art);
    };
    if (art.every(ready)) draw();
    else void Promise.all(art.map((image) => image.decode())).then(draw, () => undefined);
    return () => { active = false; };
  }, [shape, shading, color, pixels]);

  // The board canvas starts on a whole device pixel. Line the art up with it so it stays sharp.
  const snap = (value: number, origin: number) => origin + Math.round((value - origin) * pixelRatio) / pixelRatio - value;
  return <canvas ref={canvas} className="building-icon board-piece-art" aria-hidden="true" style={{
    left: snap(left, drawing.left), top: snap(top, drawing.top),
    width: pixels / pixelRatio, height: pixels / pixelRatio,
  }} />;
}
