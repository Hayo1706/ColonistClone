import type { Terrain } from "../../../../shared/board";
import brickUrl from "./sprites/brick.png";
import cactusUrl from "./sprites/cactus.png";
import grainUrl from "./sprites/grain.png";
import goldUrl from "./sprites/gold.png";
import dryGrassUrl from "./sprites/grass-dry.png";
import greenGrassUrl from "./sprites/grass-green.png";
import lumberUrl from "./sprites/lumber.png";
import oreUrl from "./sprites/ore.png";
import grayPebblesUrl from "./sprites/pebbles-gray.png";
import warmPebblesUrl from "./sprites/pebbles-warm.png";
import woolUrl from "./sprites/wool.png";

export const terrainIconUrls = {
  brick: brickUrl,
  desert: cactusUrl,
  grain: grainUrl,
  gold: goldUrl,
  lumber: lumberUrl,
  ore: oreUrl,
  wool: woolUrl,
} satisfies Record<Terrain, string>;

const spriteUrls = {
  ...terrainIconUrls,
  dryGrass: dryGrassUrl,
  greenGrass: greenGrassUrl,
  grayPebbles: grayPebblesUrl,
  warmPebbles: warmPebblesUrl,
};

type Sprite = keyof typeof spriteUrls;
type TileSprite = { image: HTMLImageElement; bottomPadding: number };
export type TileSprites = Partial<Record<Sprite, TileSprite>>;

const terrainArtwork: Record<Terrain, { flair: Sprite; iconScale?: number }> = {
  lumber: { flair: "greenGrass" },
  brick: { flair: "warmPebbles" },
  gold: { flair: "warmPebbles", iconScale: 1.35 },
  wool: { flair: "greenGrass" },
  grain: { flair: "dryGrass", iconScale: 0.83 },
  ore: { flair: "grayPebbles" },
  desert: { flair: "dryGrass" },
};

let spriteLoad: Promise<TileSprites> | undefined;

function measureBottomPadding(image: HTMLImageElement) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return 0;

  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  // Skip transparent padding and nearly transparent edge pixels.
  for (let alpha = data.length - 1; alpha >= 0; alpha -= 4) {
    if (data[alpha] >= 16) {
      const row = Math.floor(alpha / (width * 4));
      return height - row - 1;
    }
  }
  return 0;
}

export function loadTileSprites(): Promise<TileSprites> {
  spriteLoad ??= Promise.allSettled(
    Object.entries(spriteUrls).map(async ([name, url]) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [name, { image, bottomPadding: measureBottomPadding(image) }] as const;
    }),
  ).then((results) => Object.fromEntries(
    results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []),
  ));
  return spriteLoad;
}

const scaledSprites = new WeakMap<CanvasImageSource, Map<number, HTMLCanvasElement>>();

// Firefox ignores imageSmoothingQuality and samples only a few source pixels when one drawImage
// call shrinks an image a lot, so small sprites come out grainy. Halve the image step by step
// until it is less than twice the size it covers on the canvas, and reuse that copy. Stopping
// short of the exact size leaves the last, gentle step to the draw so edges stay crisp.
export function sharpSprite(image: HTMLImageElement | HTMLCanvasElement, pixelWidth: number): CanvasImageSource {
  const sourceWidth = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const sourceHeight = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const width = Math.ceil(pixelWidth);
  if (width <= 0 || width * 4 > sourceWidth) return image;
  let sizes = scaledSprites.get(image);
  if (!sizes) {
    sizes = new Map();
    scaledSprites.set(image, sizes);
  }
  const cached = sizes.get(width);
  if (cached) return cached;

  let current: CanvasImageSource = image;
  let currentWidth = sourceWidth;
  let currentHeight = sourceHeight;
  while (currentWidth >= width * 4) {
    const nextWidth = Math.ceil(currentWidth / 2);
    const nextHeight = Math.max(1, Math.round(sourceHeight * nextWidth / sourceWidth));
    const step = document.createElement("canvas");
    step.width = nextWidth;
    step.height = nextHeight;
    const context = step.getContext("2d");
    if (!context) return image;
    context.imageSmoothingQuality = "high";
    context.drawImage(current, 0, 0, currentWidth, currentHeight, 0, 0, nextWidth, nextHeight);
    current = step;
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }
  // Each zoom level needs its own size, so keep the cache from growing without bound.
  if (sizes.size >= 8) sizes.delete(sizes.keys().next().value!);
  sizes.set(width, current as HTMLCanvasElement);
  return current;
}

function drawSprite(
  context: CanvasRenderingContext2D,
  sprite: TileSprite | undefined,
  x: number,
  bottom: number,
  maxWidth: number,
  maxHeight: number,
) {
  if (!sprite) return;

  const { image, bottomPadding } = sprite;
  const scale = Math.min(maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  const pixelWidth = width * Math.hypot(context.getTransform().a, context.getTransform().b);
  context.drawImage(sharpSprite(image, pixelWidth), x - width / 2, bottom - height + bottomPadding * scale, width, height);
}

export function drawTileArtwork(
  context: CanvasRenderingContext2D,
  sprites: TileSprites,
  terrain: Terrain,
  x: number,
  artworkBottom: number,
) {
  const { flair, iconScale = 1 } = terrainArtwork[terrain];
  // The main sprites share a 192 × 192 canvas and similar visible coverage.
  const iconSize = 0.61 * iconScale;
  drawSprite(context, sprites[terrain], x, artworkBottom, iconSize, iconSize);

  for (const offset of [-0.52, 0.52]) {
    drawSprite(context, sprites[flair], x + offset, artworkBottom, 0.25, 0.18);
  }
}
