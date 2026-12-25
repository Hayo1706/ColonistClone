import type { BoardEdge } from "./boardGraph";
import type { Building, CornerPiece, Road } from "./match";

type Segment = BoardEdge & { ship: boolean };

// The longest trade route: roads and ships, where a route only changes between road and ship at one of
// the player's own buildings. Pass the land graph's edges for roads alone, or the route edges with ships.
export function playerLongestRoadPath(
  playerId: string,
  roads: readonly Road[],
  buildings: readonly Building[],
  edges: ReadonlyMap<string, BoardEdge>,
  through?: string,
  ships: readonly Road[] = [],
  // Every piece that can close a corner. Only buildings let a route change between road and ship.
  blockers: readonly CornerPiece[] = buildings,
): string[] {
  const segments = [...roads.map((road) => ({ road, ship: false })), ...ships.map((road) => ({ road, ship: true }))]
    .flatMap(({ road: { ownerId, edge }, ship }) => {
      const segment = ownerId === playerId ? edges.get(edge) : undefined;
      return segment ? [{ ...segment, ship }] : [];
    });
  const blocked = new Set(blockers.filter(({ ownerId }) => ownerId !== playerId).map(({ vertex }) => vertex));
  const harbors = new Set(buildings.filter(({ ownerId }) => ownerId === playerId).map(({ vertex }) => vertex));
  return longestRoadPath(segments, blocked, harbors, through);
}

function longestRoadPath(roads: Segment[], blocked: ReadonlySet<string>, harbors: ReadonlySet<string>, through?: string): string[] {
  const adjacent = new Map<string, Segment[]>();
  for (const road of roads) {
    for (const { id } of [road.from, road.to]) {
      const connections = adjacent.get(id) ?? [];
      connections.push(road);
      adjacent.set(id, connections);
    }
  }
  const used = new Set<string>();
  let best: string[] = [];
  function follow(vertex: string, arrivedByShip?: boolean) {
    if (used.size > best.length && (!through || used.has(through))) best = [...used];
    if (used.size > 0 && blocked.has(vertex)) return;
    for (const road of adjacent.get(vertex) ?? []) {
      if (used.has(road.id)) continue;
      if (arrivedByShip !== undefined && arrivedByShip !== road.ship && !harbors.has(vertex)) continue;
      const other = road.from.id === vertex ? road.to.id : road.from.id;
      used.add(road.id);
      follow(other, road.ship);
      used.delete(road.id);
    }
  }
  for (const vertex of adjacent.keys()) follow(vertex);
  return best;
}
