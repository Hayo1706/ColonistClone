import type { Board, BoardPosition } from "./board";
import { boardGraph, tileVertices, type BoardEdge } from "./boardGraph";
import type { Building, Road } from "./match";

export type Ship = Road;

const sideNeighbors = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]] as const;

export function positionKey({ q, r }: BoardPosition) {
  return `${q},${r}`;
}

export function neighborPositions({ q, r }: BoardPosition): BoardPosition[] {
  return sideNeighbors.map(([dq, dr]) => ({ q: q + dq, r: r + dr }));
}

export function tileEdges(position: BoardPosition): BoardEdge[] {
  const corners = tileVertices(position);
  return corners.map((from, index) => {
    const to = corners[(index + 1) % corners.length];
    return { id: [from.id, to.id].sort().join("|"), from, to };
  });
}

export type SeaGeometry = {
  // Sea hexes: the map's ocean and harbor cells, or every open hex beside the land when it lists no ocean.
  sea: BoardPosition[];
  seaKeys: ReadonlySet<string>;
  // Every edge of a sea hex. Coastal edges also belong to the land graph, so either a road or a ship fits there.
  shipEdges: ReadonlyMap<string, BoardEdge>;
  // Land and sea edges together, for routes that mix roads and ships.
  routeEdges: ReadonlyMap<string, BoardEdge>;
};

// The geometry depends only on cell positions, which never change once a board exists.
const geometries = new WeakMap<readonly BoardPosition[], { count: number; geometry: SeaGeometry }>();

export function seaGeometry(board: Board): SeaGeometry {
  const cached = geometries.get(board.tiles);
  if (cached?.count === board.tiles.length) return cached.geometry;
  const land = new Set(board.tiles.map(positionKey));
  const traders = new Set(board.traders.map(positionKey));
  const seaKeys = new Set<string>();
  const sea: BoardPosition[] = [];
  const addSea = (position: BoardPosition) => {
    const key = positionKey(position);
    if (land.has(key) || traders.has(key) || seaKeys.has(key)) return;
    seaKeys.add(key);
    sea.push({ q: position.q, r: position.r });
  };
  for (const cell of board.water ?? []) addSea(cell);
  for (const boat of board.boats ?? []) addSea(boat);
  // A map that lists water cells sets its sea exactly, so ships stay on the drawn board. Other maps
  // treat every open hex beside the land as sea. The pirate's start hex alone does not count as a list.
  const pirate = board.pirate && positionKey(board.pirate);
  const listsWater = board.water?.some((cell) => positionKey(cell) !== pirate);
  if (!listsWater) for (const tile of board.tiles) neighborPositions(tile).forEach(addSea);
  const shipEdges = new Map<string, BoardEdge>();
  for (const cell of sea) {
    for (const edge of tileEdges(cell)) if (!shipEdges.has(edge.id)) shipEdges.set(edge.id, edge);
  }
  const routeEdges = new Map(boardGraph(board).edges);
  for (const [id, edge] of shipEdges) if (!routeEdges.has(id)) routeEdges.set(id, edge);
  const geometry = { sea, seaKeys, shipEdges, routeEdges };
  geometries.set(board.tiles, { count: board.tiles.length, geometry });
  return geometry;
}

export function isSeaPosition(board: Board, position: BoardPosition) {
  return seaGeometry(board).seaKeys.has(positionKey(position));
}

// The id of the island a land vertex belongs to. Two land hexes that share a corner always share a
// side too, and neighbouring tiles share an island unless one is a desert border. A corner between
// a desert border and another island belongs to that other island.
export function islandAt(board: Board, vertex: string) {
  const borders = new Set(board.islandBorders?.map(positionKey));
  let border: number | undefined;
  for (const { id, tiles } of board.islands ?? []) {
    for (const tile of tiles) {
      if (!tileVertices(tile).some((corner) => corner.id === vertex)) continue;
      if (!borders.has(positionKey(tile))) return id;
      border ??= id;
    }
  }
  return border;
}

// Ships on the sides of a sea hex. The pirate steals from their owners and blocks them.
export function shipsAround(ships: readonly Ship[], position: BoardPosition) {
  const sides = new Set(tileEdges(position).map(({ id }) => id));
  return ships.filter(({ edge }) => sides.has(edge));
}

export function buildingsAround(buildings: readonly Building[], position: BoardPosition) {
  const corners = new Set(tileVertices(position).map(({ id }) => id));
  return buildings.filter(({ vertex }) => corners.has(vertex));
}
