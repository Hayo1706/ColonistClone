import type { Board, BoardPosition, TradeBoat } from "./board";

export const latticeCorners = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]] as const;
export type Vertex = { id: string; x: number; y: number };
export type BoardEdge = { id: string; from: Vertex; to: Vertex };

export function hexLatticeCenter({ q, r }: BoardPosition) {
  return { x: 2 * q + r, y: 3 * r };
}

export function tileVertices(position: BoardPosition): Vertex[] {
  const center = hexLatticeCenter(position);
  return latticeCorners.map(([dx, dy]) => {
    const x = center.x + dx;
    const y = center.y + dy;
    return { id: `${x},${y}`, x, y };
  });
}

export function boatVertices({ shore, side }: TradeBoat): [Vertex, Vertex] {
  const vertices = tileVertices(shore);
  return [vertices[side], vertices[(side + 1) % vertices.length]];
}

export type BoardGraph = { vertices: ReadonlyMap<string, Vertex>; edges: ReadonlyMap<string, BoardEdge> };

// The graph depends only on tile positions, which never change once a board exists.
const graphs = new WeakMap<readonly BoardPosition[], { count: number; graph: BoardGraph }>();

export function boardGraph(board: Board): BoardGraph {
  const cached = graphs.get(board.tiles);
  if (cached?.count === board.tiles.length) return cached.graph;
  const vertices = new Map<string, Vertex>();
  const edges = new Map<string, BoardEdge>();
  for (const tile of board.tiles) {
    const corners = tileVertices(tile);
    corners.forEach((from, index) => {
      vertices.set(from.id, from);
      const to = corners[(index + 1) % corners.length];
      const id = [from.id, to.id].sort().join("|");
      if (!edges.has(id)) edges.set(id, { id, from, to });
    });
  }
  const graph = { vertices, edges };
  graphs.set(board.tiles, { count: board.tiles.length, graph });
  return graph;
}
