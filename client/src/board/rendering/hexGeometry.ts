import type { BoardPosition } from "../../../../shared/board";
import { hexLatticeCenter, latticeCorners, tileVertices } from "../../../../shared/boardGraph";

type Point = { x: number; y: number };
type Edge = { from: Point; to: Point };
type CoastPoint = Point & { normalX: number; normalY: number; variation: number };
type CoastLoop = { points: CoastPoint[]; enclosedWater: boolean };

const apothem = Math.sqrt(3) / 2;
const edgeSamples = [0.2, 0.4, 0.6, 0.8];
// Outward displacement, measured in hex radii.
export const shorelineOffset = { min: 0.01, max: 0.085 };

export function latticePoint({ x, y }: Point): Point {
  return { x: x * apothem, y: y / 2 };
}

export const hexCorners = latticeCorners.map(([x, y]) => latticePoint({ x, y }));

export function hexCenter(position: BoardPosition): Point {
  return latticePoint(hexLatticeCenter(position));
}

function pointKey({ x, y }: Point) {
  return `${x},${y}`;
}

function shorelineNoise({ x, y }: Point, step: number) {
  // Coordinate-based noise keeps the shape stable when the canvas is resized.
  const hash = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(step, 1442695041);
  const mixed = Math.imul(hash ^ (hash >>> 13), 1274126177);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 0xffffffff;
}

function smoothCoastline(edges: Edge[]): CoastPoint[] {
  // Spread the noise across several edges and wrap it at the end of the loop.
  const controlCount = Math.max(3, Math.round(edges.length / 2.5));
  const offsets = Array.from({ length: controlCount }, (_, index) =>
    shorelineOffset.min + shorelineNoise(edges[0].from, index + 1)
      * (shorelineOffset.max - shorelineOffset.min),
  );

  return edges.flatMap(({ from, to }, edgeIndex) => {
    const x = from.x * apothem;
    const y = from.y / 2;
    const dx = (to.x - from.x) * apothem;
    const dy = (to.y - from.y) / 2;

    return edgeSamples.map((distance, sampleIndex) => {
      const progress = (edgeIndex + distance) * controlCount / edges.length;
      const index = Math.floor(progress);
      const fraction = progress - index;
      const blend = fraction * fraction * (3 - 2 * fraction);
      const offset = offsets[index] + (offsets[(index + 1) % controlCount] - offsets[index]) * blend;
      const swell = 2 * (offset - shorelineOffset.min) / (shorelineOffset.max - shorelineOffset.min) - 1;
      const scallop = 2 * shorelineNoise(from, sampleIndex + 17) - 1;
      return {
        x: x + dx * distance + dy * offset,
        y: y + dy * distance - dx * offset,
        normalX: dy,
        normalY: -dx,
        variation: 0.6 * swell + 0.4 * scallop,
      };
    });
  });
}

export function coastline(positions: BoardPosition[]): CoastLoop[] {
  const edges = new Map<string, Edge>();
  for (const position of positions) {
    const corners = tileVertices(position);
    corners.forEach((from, index) => {
      const to = corners[(index + 1) % corners.length];
      const reverse = `${pointKey(to)}:${pointKey(from)}`;
      if (!edges.delete(reverse)) {
        edges.set(`${pointKey(from)}:${pointKey(to)}`, { from, to });
      }
    });
  }

  // Only exposed edges remain. Follow each loop, including holes and islands.
  const outgoing = new Map([...edges.values()].map((edge) => [pointKey(edge.from), edge]));
  const loops: CoastLoop[] = [];
  for (const start of outgoing.values()) {
    const boundary: Edge[] = [];
    let edge: Edge | undefined = start;
    while (edge) {
      const { from, to } = edge;
      outgoing.delete(pointKey(from));
      boundary.push(edge);
      edge = outgoing.get(pointKey(to));
    }
    const signedArea = boundary.reduce((sum, { from, to }) => sum + from.x * to.y - to.x * from.y, 0);
    loops.push({ points: smoothCoastline(boundary), enclosedWater: signedArea < 0 });
  }
  return loops;
}
