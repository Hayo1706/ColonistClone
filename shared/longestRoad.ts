import type { BoardEdge } from "./boardGraph";
import type { Building, Road } from "./match";

export function playerLongestRoadPath(
  playerId: string,
  roads: readonly Road[],
  buildings: readonly Building[],
  edges: ReadonlyMap<string, BoardEdge>,
  through?: string,
): string[] {
  const segments = roads.flatMap(({ ownerId, edge }) => {
    const segment = ownerId === playerId ? edges.get(edge) : undefined;
    return segment ? [segment] : [];
  });
  const blocked = new Set(buildings.filter(({ ownerId }) => ownerId !== playerId).map(({ vertex }) => vertex));
  return longestRoadPath(segments, blocked, through);
}

export function longestRoadPath(roads: BoardEdge[], blocked: ReadonlySet<string>, through?: string): string[] {
  const adjacent = new Map<string, BoardEdge[]>();
  for (const road of roads) {
    for (const { id } of [road.from, road.to]) {
      const connections = adjacent.get(id) ?? [];
      connections.push(road);
      adjacent.set(id, connections);
    }
  }
  const used = new Set<string>();
  let best: string[] = [];
  function follow(vertex: string) {
    if (used.size > best.length && (!through || used.has(through))) best = [...used];
    if (used.size > 0 && blocked.has(vertex)) return;
    for (const road of adjacent.get(vertex) ?? []) {
      if (used.has(road.id)) continue;
      const other = road.from.id === vertex ? road.to.id : road.from.id;
      used.add(road.id);
      follow(other);
      used.delete(road.id);
    }
  }
  for (const vertex of adjacent.keys()) follow(vertex);
  return best;
}
