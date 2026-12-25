import type { PortUpgrade } from "../../../../shared/match";
import { resources, terrains, type Board, type BoardPosition, type BoardTile, type Terrain, type TradeBoat } from "../../../../shared/board";
import { boardGraph, boatVertices } from "../../../../shared/boardGraph";
import { seaGeometry } from "../../../../shared/seafarers";
import { drawProductionBadge } from "./drawProductionBadge";
import { coastline, hexCenter, hexCorners, latticePoint, shorelineOffset } from "./hexGeometry";
import { drawTileArtwork, sharpSprite, type TileSprites } from "./tileArtwork";

const sandColor = "#deb56a";
const coastBands = [
  { color: "#56add2", width: 0.62, variation: 0.055 },
  { color: "#7ecbf0", width: 0.445, variation: 0.038 },
  { color: "#eee4bd", width: 0.325, variation: 0.019 },
  { color: "#e7cb90", width: 0.212, variation: 0.009 },
  { color: sandColor, width: 0.145, variation: 0 },
];
// Shallow water glows around the island before it drops off into the deep sea. Layered strokes
// instead of a canvas shadow blur, which is slow in Firefox on a large zoomed canvas.
const shallowGlow = { reach: 0.2, layers: 4, color: "92, 196, 232", opacity: 0.16 };
const coastFoam = {
  inner: "rgba(255, 255, 255, 0.7)",
  line: 0.016,
  outer: "rgba(235, 248, 255, 0.45)",
  gap: 0.045,
  dash: [0.16, 0.13],
};
const tileRadius = 0.945;
// Tile rims scale with the hex, including while the camera scales the canvas.
const tileContourInset = 0.028;
const tileBorderInset = 0.12;
const boatRadius = 0.40;
const boatContourInset = 0.016;
const boatBorderInset = 0.07;
const boatYellow = "#f4d781";
const upgradeGlow = 0.16;
const boatIcons = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

function boatIcon(image: HTMLImageElement) {
  const cached = boatIcons.get(image);
  if (cached) return cached;
  const icon = document.createElement("canvas");
  icon.width = image.naturalWidth;
  icon.height = image.naturalHeight;
  const context = icon.getContext("2d");
  if (!context) return image;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, icon.width, icon.height);
  const { data } = pixels;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] === 0) continue;
    const luminance = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
    // Keep dark contours and interior marks, then lift the midtones into gold.
    const gold = Math.min(1, Math.max(0, (luminance - 30) / 86));
    const highlight = Math.max(0, (luminance - 116) / 139);
    data[index] = 51 + 193 * gold + 11 * highlight;
    data[index + 1] = 29 + 186 * gold + 23 * highlight;
    data[index + 2] = 21 + 108 * gold + 55 * highlight;
  }
  context.putImageData(pixels, 0, 0);
  boatIcons.set(image, icon);
  return icon;
}

type TileFinish = {
  base?: string;
  glow?: string;
  faceEdges?: readonly [string, string];
  bevel: string;
  lowerBevel?: string;
  contourColor?: string;
  bevelLines?: { upper: string; lower: string };
};

const finishes: Partial<Record<Terrain, TileFinish>> = {
  lumber: { base: "#0b913d", glow: "#1b9b34", bevel: "#85ad3e" },
  brick: { base: "#de5c24", glow: "#e7732d", bevel: "#f39a3c" },
  gold: { base: "#ca9d3e", glow: "#dfb451", bevel: "#edc66c" },
  wool: { base: "#8ab50e", glow: "#a0b602", bevel: "#c1ca32" },
  grain: { bevel: "#f4c740" },
  ore: { bevel: "#bcc5bf" },
  desert: {
    glow: "#dad194",
    faceEdges: ["#cdc586", "#c5bd7d"],
    bevel: "#d4c99b",
    lowerBevel: "#938658",
    contourColor: "#655735",
    bevelLines: { upper: "#70643a", lower: "#efe5b6" },
  },
};

function tint(hex: string, amount: number) {
  const rgb = Number.parseInt(hex.slice(1), 16);
  const target = amount < 0 ? 0 : 255;
  const channels = [16, 8, 0].map((shift) => {
    const channel = (rgb >> shift) & 255;
    return Math.round(channel + (target - channel) * Math.abs(amount));
  });
  return `rgb(${channels.join(", ")})`;
}

function hexPath(x: number, y: number, radius: number) {
  const path = new Path2D();
  hexCorners.forEach((corner, index) => {
    const nextX = x + corner.x * radius;
    const nextY = y + corner.y * radius;
    if (index === 0) path.moveTo(nextX, nextY);
    else path.lineTo(nextX, nextY);
  });
  path.closePath();
  return path;
}

const coastPaths = new WeakMap<Board["tiles"], ReturnType<typeof buildCoastPaths>>();

function buildCoastPaths(tiles: Board["tiles"]) {
  const loops = coastline(tiles);
  return coastBands.map((band) => {
    const path = new Path2D();
    const openShore = new Path2D();
    const enclosedShore = new Path2D();
    for (const { points: loop, enclosedWater } of loops) {
      const shore = new Path2D();
      const points = loop.map(({ x, y, normalX, normalY, variation }) => ({
        x: x + normalX * variation * band.variation,
        y: y + normalY * variation * band.variation,
      }));
      const first = points[0];
      const last = points[points.length - 1];
      shore.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
      points.forEach((point, index) => {
        const next = points[(index + 1) % points.length];
        shore.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
      });
      shore.closePath();
      path.addPath(shore);
      (enclosedWater ? enclosedShore : openShore).addPath(shore);
    }

    return { band, path, openShore, enclosedShore };
  });
}

function drawCoast(context: CanvasRenderingContext2D, tiles: Board["tiles"]) {
  let paths = coastPaths.get(tiles);
  if (!paths) {
    paths = buildCoastPaths(tiles);
    coastPaths.set(tiles, paths);
  }
  context.lineJoin = "round";
  const [outer] = paths;
  for (let layer = shallowGlow.layers; layer >= 1; layer -= 1) {
    context.strokeStyle = `rgba(${shallowGlow.color}, ${shallowGlow.opacity})`;
    context.lineWidth = outer.band.width + 2 * shallowGlow.reach * layer / shallowGlow.layers;
    context.stroke(outer.openShore);
  }
  for (const [index, { band, path, openShore, enclosedShore }] of paths.entries()) {
    if (index === 0) {
      // Broken foam just beyond the surf, drawn once with the rest of the board.
      context.save();
      context.lineCap = "round";
      context.setLineDash(coastFoam.dash);
      context.strokeStyle = coastFoam.outer;
      context.lineWidth = band.width + coastFoam.gap * 2;
      context.stroke(openShore);
      context.restore();
    } else if (index === 1) {
      // A thin unbroken foam line where the surf meets the shallows.
      context.strokeStyle = coastFoam.inner;
      context.lineWidth = band.width + coastFoam.line * 2;
      context.stroke(openShore);
      context.lineWidth = band.width * 0.72 + coastFoam.line * 2;
      context.stroke(enclosedShore);
    }
    context.fillStyle = band.color;
    context.strokeStyle = band.color;
    context.lineWidth = band.width;
    context.fill(path, "evenodd");
    context.stroke(openShore);
    // Keep lake centers open even when they occupy just one hex.
    context.lineWidth = band.width * 0.72;
    context.stroke(enclosedShore);
  }
}

function drawBevelAccent(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  {
    color,
    edges,
    start = 0.18,
    end = 0.78,
    opacity = 0.68,
  }: { color: string; edges: number[]; start?: number; end?: number; opacity?: number },
) {
  const accent = new Path2D();
  for (const index of edges) {
    const from = hexCorners[index];
    const to = hexCorners[(index + 1) % hexCorners.length];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    accent.moveTo(x + radius * (from.x + dx * start), y + radius * (from.y + dy * start));
    accent.lineTo(x + radius * (from.x + dx * end), y + radius * (from.y + dy * end));
  }
  context.save();
  context.strokeStyle = color;
  context.globalAlpha = opacity;
  context.lineWidth = 0.018;
  context.lineCap = "round";
  context.stroke(accent);
  context.restore();
}

function drawTile(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  tile: BoardTile,
  sprites: TileSprites,
) {
  const { terrain, productionNumber } = tile;
  const { color } = terrains[terrain];
  const hasProductionBadge = productionNumber !== undefined;
  const finish = finishes[terrain];
  const base = finish?.base ?? color;
  const glow = finish?.glow ?? tint(base, 0.08);
  const bevel = finish?.bevel ?? tint(base, 0.24);
  const lowerBevel = finish?.lowerBevel;
  const border = context.createLinearGradient(x, y - tileRadius, x, y + tileRadius);
  border.addColorStop(0, bevel);
  border.addColorStop(0.24, bevel);
  border.addColorStop(0.5, lowerBevel ? tint(bevel, -0.13) : base);
  border.addColorStop(0.74, lowerBevel ?? tint(base, -0.25));
  border.addColorStop(0.89, lowerBevel ?? tint(base, -0.16));
  border.addColorStop(1, lowerBevel ?? tint(base, -0.34));

  const pixelScale = context.getTransform().a;
  const outerPath = hexPath(x, y, tileRadius);
  const bevelPath = hexPath(x, y, tileRadius - tileContourInset);
  const innerRadius = tileRadius - tileBorderInset;
  const innerPath = hexPath(x, y, innerRadius);

  context.save();
  // Canvas shadow lengths use backing-store pixels even under a transform.
  context.shadowColor = "rgba(46, 32, 16, 0.24)";
  context.shadowBlur = 0.045 * pixelScale;
  context.shadowOffsetX = 0.018 * pixelScale;
  context.shadowOffsetY = 0.025 * pixelScale;
  context.fillStyle = finish?.contourColor ?? tint(base, -0.58);
  context.fill(outerPath);
  context.restore();
  context.fillStyle = border;
  context.fill(bevelPath);

  const face = finish?.faceEdges
    ? context.createRadialGradient(x - 0.05, y - 0.16, 0.025, x, y - 0.12, 0.96)
    : context.createRadialGradient(x - 0.06, y - 0.33, 0.015, x, y - 0.17, 0.7);
  face.addColorStop(0, glow);
  if (finish?.faceEdges) {
    face.addColorStop(0.44, base);
    face.addColorStop(0.64, base);
    face.addColorStop(0.86, finish.faceEdges[0]);
    face.addColorStop(1, finish.faceEdges[1]);
  } else {
    face.addColorStop(0.18, glow);
    face.addColorStop(0.82, base);
    face.addColorStop(1, base);
  }
  context.fillStyle = face;
  context.fill(innerPath);
  // Darken the face toward the rim so the artwork sits in a soft, lit hollow.
  const vignette = context.createRadialGradient(x - 0.08, y - 0.22, 0.3, x, y, innerRadius * 1.02);
  // Shade with a deeper tone of the tile's own colour so the terrain stays saturated.
  const shade = tint(base, -0.45).replace("rgb(", "rgba(").replace(")", ", ");
  vignette.addColorStop(0.45, `${shade}0)`);
  vignette.addColorStop(1, `${shade}0.22)`);
  context.fillStyle = vignette;
  context.fill(innerPath);

  // The rim casts its own shadow onto the face.
  const rim = new Path2D(bevelPath);
  rim.addPath(innerPath);
  context.save();
  context.clip(innerPath);
  context.shadowColor = "rgba(35, 22, 12, 0.32)";
  context.shadowBlur = 0.028 * pixelScale;
  context.shadowOffsetX = 0.008 * pixelScale;
  context.shadowOffsetY = 0.012 * pixelScale;
  context.fillStyle = border;
  context.fill(rim, "evenodd");
  context.restore();

  const bevelLines = finish?.bevelLines;
  const accentRadius = innerRadius + (tileBorderInset - tileContourInset) * (bevelLines ? 0.14 : 0.36);
  if (bevelLines) {
    const extent = { start: 0.06, end: 0.94, opacity: 0.85 };
    drawBevelAccent(context, x, y, accentRadius, { ...extent, color: bevelLines.upper, edges: [5, 0] });
    drawBevelAccent(context, x, y, accentRadius, { ...extent, color: bevelLines.lower, edges: [2, 3] });
  } else {
    drawBevelAccent(context, x, y, accentRadius, { color: bevel, edges: [2, 3] });
    // Catch the light along the upper rim.
    drawBevelAccent(context, x, y, tileRadius - tileContourInset * 1.9,
      { color: "#fff8de", edges: [5, 0], start: 0.12, end: 0.88, opacity: 0.38 });
  }

  context.save();
  context.clip(innerPath);
  const artworkBottom = y - (hasProductionBadge ? 0.29 : 0.12);
  drawTileArtwork(context, sprites, terrain, x, artworkBottom);
  context.restore();

  if (hasProductionBadge) {
    drawProductionBadge(context, x, y + 0.27, productionNumber);
  }

}

export function drawFog(context: CanvasRenderingContext2D, x: number, y: number, { q, r }: BoardPosition) {
  let seed = Math.imul(q, 374761393) ^ Math.imul(r, 668265263);
  const ripple = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const edge = hexCorners.flatMap((corner, side) => {
    const next = hexCorners[(side + 1) % hexCorners.length];
    return Array.from({ length: 5 }, (_, i) => ({
      x: corner.x + (next.x - corner.x) * i / 5,
      y: corner.y + (next.y - corner.y) * i / 5,
      spread: 0.1 + ripple() * 0.25,
    }));
  });
  context.save();
  const mist = context.createLinearGradient(x, y - 1, x, y + 1);
  mist.addColorStop(0, "#e5f1f3");
  mist.addColorStop(1, "#879faa");
  context.fillStyle = mist;
  // Build up opacity toward the tile so its edge blends into the surrounding mist.
  const steps = 18;
  for (let step = 0; step < steps; step += 1) {
    const falloff = 1 - (step + 1) / steps;
    const outline = new Path2D();
    for (const [index, point] of edge.entries()) {
      const radius = tileRadius + point.spread * falloff;
      const px = x + point.x * radius;
      const py = y + point.y * radius;
      if (index === 0) outline.moveTo(px, py);
      else outline.lineTo(px, py);
    }
    outline.closePath();
    context.globalAlpha = 1 / (steps - step);
    context.fill(outline);
  }
  context.globalAlpha = 1;
  for (const [baseX, baseY, size] of [[-0.65, 0.15, 0.58], [-0.27, -0.37, 0.66], [0.27, -0.42, 0.65], [0.67, 0.05, 0.57], [0.38, 0.48, 0.64], [-0.27, 0.48, 0.68]]) {
    const dx = baseX + (ripple() - 0.5) * 0.16;
    const dy = baseY + (ripple() - 0.5) * 0.16;
    const radius = size + (ripple() - 0.5) * 0.14;
    const puff = context.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, radius);
    puff.addColorStop(0, "rgba(247, 252, 255, 0.88)");
    puff.addColorStop(1, "rgba(247, 252, 255, 0)");
    context.fillStyle = puff;
    context.fillRect(x + dx - radius, y + dy - radius, radius * 2, radius * 2);
  }
  context.restore();
}

function drawTrader(context: CanvasRenderingContext2D, x: number, y: number) {
  const label = "Trader";
  const width = context.measureText(label).width + 0.26;
  context.beginPath();
  context.roundRect(x - width / 2, y - 0.17, width, 0.34, 0.12);
  context.fillStyle = "#fff0c6";
  context.fill();
  context.strokeStyle = "#9a4e10";
  context.lineWidth = 0.025;
  context.stroke();
  context.fillStyle = "#53310e";
  context.fillText(label, x, y);
}

function drawBoat(context: CanvasRenderingContext2D, boat: TradeBoat, sprites: TileSprites, showNumbers: boolean, upgrade?: PortUpgrade) {
  const { x, y } = hexCenter(boat);
  const shore = hexCenter(boat.shore);
  const deviceScale = context.getTransform().a;
  context.save();
  context.lineCap = "butt";
  for (const vertex of boatVertices(boat)) {
    const corner = latticePoint(vertex);
    const endX = shore.x + (corner.x - shore.x) * tileRadius;
    const endY = shore.y + (corner.y - shore.y) * tileRadius;
    const gap = 0.13 / Math.hypot(endX - x, endY - y);
    const bridgeX = endX + (x - endX) * gap;
    const bridgeY = endY + (y - endY) * gap;
    const finish = context.createLinearGradient(x, y, bridgeX, bridgeY);
    finish.addColorStop(0, "#ac794e");
    finish.addColorStop(1, "#d2a36c");
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(bridgeX, bridgeY);
    context.strokeStyle = "#482d20";
    context.lineWidth = 0.14;
    context.stroke();
    context.strokeStyle = finish;
    context.lineWidth = 0.14 - boatContourInset * 2;
    context.stroke();
    // A plank seam down the middle of the pier.
    context.strokeStyle = "rgba(72, 45, 32, 0.45)";
    context.lineWidth = 0.012;
    context.stroke();
  }

  if (upgrade) {
    // Upgraded ports glow so they stand out from the rest.
    const glow = context.createRadialGradient(x, y, boatRadius - 0.02, x, y, boatRadius + upgradeGlow);
    glow.addColorStop(0, "rgba(255, 204, 67, 0.8)");
    glow.addColorStop(0.4, "rgba(255, 204, 67, 0.3)");
    glow.addColorStop(1, "rgba(255, 204, 67, 0)");
    context.beginPath();
    context.arc(x, y, boatRadius + upgradeGlow, 0, Math.PI * 2);
    context.fillStyle = glow;
    context.fill();
  }

  context.beginPath();
  context.arc(x, y, boatRadius, 0, Math.PI * 2);
  context.fillStyle = "#482d20";
  context.fill();
  const rim = context.createLinearGradient(x, y - boatRadius, x, y + boatRadius);
  rim.addColorStop(0, "#d2a36c");
  rim.addColorStop(0.28, "#ac794e");
  rim.addColorStop(1, "#593923");
  context.beginPath();
  context.arc(x, y, boatRadius - boatContourInset, 0, Math.PI * 2);
  context.fillStyle = rim;
  context.fill();
  const faceRadius = boatRadius - boatBorderInset;
  context.beginPath();
  context.arc(x, y, faceRadius + boatContourInset * 0.6, 0, Math.PI * 2);
  context.fillStyle = "#4f3222";
  context.fill();
  const face = context.createRadialGradient(x - 0.09, y - 0.19, 0.02, x, y, faceRadius);
  face.addColorStop(0, "#a8744b");
  face.addColorStop(1, "#5f3d29");
  context.beginPath();
  context.arc(x, y, faceRadius, 0, Math.PI * 2);
  context.fillStyle = face;
  context.fill();

  const resource = boat.resource;
  const sprite = resource === "any" ? undefined : sprites[resource]?.image;
  if (sprite) {
    const scale = 0.34 / Math.max(sprite.naturalWidth, sprite.naturalHeight);
    const width = sprite.naturalWidth * scale;
    const height = sprite.naturalHeight * scale;
    context.drawImage(sharpSprite(boatIcon(sprite), width * deviceScale), x - width / 2, y - 0.105 - height / 2, width, height);
  } else {
    drawBoatLabel(context, resource === "any" ? "?" : resources[resource].label[0], x, y - 0.11, 34);
  }
  const rate = upgrade ? `${upgrade.rate.give}:${upgrade.rate.receive}` : resource === "any" ? "3:1" : "2:1";
  if (showNumbers) drawBoatLabel(context, rate, x, y + 0.2, upgrade ? 30 : 24);
  if (upgrade) {
    context.beginPath();
    context.arc(x, y, boatRadius - boatContourInset, 0, Math.PI * 2);
    context.strokeStyle = boatYellow;
    context.lineWidth = 0.055;
    context.stroke();
  }
  context.restore();
}

function drawBoatLabel(context: CanvasRenderingContext2D, label: string, x: number, y: number, size: number) {
  context.save();
  context.translate(x, y);
  // Use a pixel-sized font and scale it down to board units.
  context.scale(0.01, 0.01);
  context.font = `800 ${size}px system-ui, sans-serif`;
  context.fillStyle = "rgba(40, 22, 12, 0.6)";
  context.fillText(label, 0, 2);
  context.fillStyle = boatYellow;
  context.fillText(label, 0, 0);
  context.restore();
}

export type BoardCamera = { zoom: number; panX: number; panY: number };
export const initialCamera: BoardCamera = { zoom: 1, panX: 0, panY: 0 };
export const maxZoom = 3.5;
/** The board and its pieces are always laid out and drawn fully zoomed in. Zooming only scales them down, so
    nothing is redrawn and everything stays sharp. */
export const layoutCamera: BoardCamera = { zoom: maxZoom, panX: 0, panY: 0 };

const boardBounds = new WeakMap<Board, ReturnType<typeof measureBoard>>();

function measureBoard(board: Board) {
  const tiles = board.tiles.map(hexCenter);
  const points = [...tiles, ...[...board.traders, ...(board.water ?? [])].map(hexCenter)];
  const boats = (board.boats ?? []).map(hexCenter);
  const outerSurf = coastBands[0];
  const coastAllowance = outerSurf.width / 2 + outerSurf.variation + shorelineOffset.max
    + shallowGlow.reach;
  // Leave room for the glow around an upgraded port so the canvas edge does not cut it off.
  const boatAllowance = boatRadius + upgradeGlow + 0.02;
  const minX = Math.min(...points.map(({ x }) => x - hexCorners[1].x - coastAllowance), ...boats.map(({ x }) => x - boatAllowance));
  const maxX = Math.max(...points.map(({ x }) => x + hexCorners[1].x + coastAllowance), ...boats.map(({ x }) => x + boatAllowance));
  const minY = Math.min(...points.map(({ y }) => y - 1 - coastAllowance), ...boats.map(({ y }) => y - boatAllowance));
  const maxY = Math.max(...points.map(({ y }) => y + 1 + coastAllowance), ...boats.map(({ y }) => y + boatAllowance));
  const centerX = tiles.length
    ? (Math.min(...tiles.map(({ x }) => x)) + Math.max(...tiles.map(({ x }) => x))) / 2
    : (minX + maxX) / 2;
  const centerY = tiles.length
    ? (Math.min(...tiles.map(({ y }) => y)) + Math.max(...tiles.map(({ y }) => y))) / 2
    : (minY + maxY) / 2;
  // Keep room for the artwork around the map without letting it shift the tile center.
  return {
    width: 2 * Math.max(maxX - centerX, centerX - minX),
    height: 2 * Math.max(maxY - centerY, centerY - minY),
    centerX, centerY,
  };
}

export function getBoardView(board: Board, width: number, height: number, camera = initialCamera) {
  let bounds = boardBounds.get(board);
  if (!bounds) {
    bounds = measureBoard(board);
    boardBounds.set(board, bounds);
  }
  const gutter = Math.min(width, height) * 0.055;
  const scale = camera.zoom * Math.min(
    (width - 2 * gutter) / bounds.width,
    (height - 2 * gutter) / bounds.height,
  );
  return {
    scale,
    originX: width / 2 + camera.panX - bounds.centerX * scale,
    originY: height / 2 + camera.panY - bounds.centerY * scale,
    boardWidth: bounds.width * scale,
    boardHeight: bounds.height * scale,
  };
}

// In Seafarers, faint lines on the open sea show the sides a ship can sail along. Coastal sides already
// read as the shore, so only sides with water on both hexes get a line, stopping short of each corner.
function drawSeaLanes(context: CanvasRenderingContext2D, board: Board, lineWidth: number) {
  const { edges } = boardGraph(board);
  const inset = 0.2;
  context.beginPath();
  for (const [id, { from, to }] of seaGeometry(board).shipEdges) {
    if (edges.has(id)) continue;
    const a = latticePoint(from);
    const b = latticePoint(to);
    context.moveTo(a.x + (b.x - a.x) * inset, a.y + (b.y - a.y) * inset);
    context.lineTo(b.x + (a.x - b.x) * inset, b.y + (a.y - b.y) * inset);
  }
  context.strokeStyle = "rgba(230, 246, 255, 0.2)";
  context.lineWidth = lineWidth;
  context.lineCap = "round";
  context.stroke();
}

export function drawBoard(
  context: CanvasRenderingContext2D,
  board: Board,
  width: number,
  height: number,
  sprites: TileSprites = {},
  camera = initialCamera,
  showNumbers = true,
  showFog = true,
  portUpgrades?: readonly PortUpgrade[],
  showSeaLanes = false,
) {
  const { scale, originX, originY } = getBoardView(board, width, height, camera);

  context.save();
  context.translate(originX, originY);
  context.scale(scale, scale);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `700 ${Math.min(22 * camera.zoom / scale, 0.31)}px system-ui, sans-serif`;
  drawCoast(context, board.tiles);
  if (showSeaLanes) drawSeaLanes(context, board, Math.max(camera.zoom / scale, 0.035));
  for (const tile of board.tiles) {
    if (tile.fogged) continue;
    const { x, y } = hexCenter(tile);
    drawTile(context, x, y, showNumbers ? tile : { ...tile, productionNumber: undefined }, sprites);
  }
  if (showFog) {
    for (const tile of board.tiles) {
      if (!tile.fogged) continue;
      const { x, y } = hexCenter(tile);
      drawFog(context, x, y, tile);
    }
  }
  for (const trader of board.traders) {
    const { x, y } = hexCenter(trader);
    drawTrader(context, x, y);
  }
  for (const boat of board.boats ?? []) {
    const upgrade = portUpgrades?.find(({ q, r }) => q === boat.q && r === boat.r);
    drawBoat(context, boat, sprites, showNumbers, upgrade);
  }
  context.restore();
}
