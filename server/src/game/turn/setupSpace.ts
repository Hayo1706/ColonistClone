import type { BoardEdge, Vertex } from "../../../../shared/boardGraph";

export function setupSettlementTargets(
  candidates: string[], vertices: Map<string, Vertex>, edges: Iterable<BoardEdge>, placements: number,
) {
  if (placements <= 1) return candidates;

  const adjacent = new Map(candidates.map((id) => [id, [] as string[]]));
  for (const { from, to } of edges) {
    if (!adjacent.has(from.id) || !adjacent.has(to.id)) continue;
    adjacent.get(from.id)?.push(to.id);
    adjacent.get(to.id)?.push(from.id);
  }
  // Hex vertices sit on alternating lattice rows. Every board edge joins the two sets.
  const firstSide = candidates.filter((id) => (vertices.get(id)!.y - 1) % 3 === 0);

  return candidates.filter((candidate) => {
    const taken = new Set([candidate, ...adjacent.get(candidate)!]);
    const remaining = candidates.length - taken.size;
    if (remaining < placements - 1) return false;

    const matches = new Map<string, string>();
    function pair(vertex: string, visited: Set<string>) {
      for (const neighbor of adjacent.get(vertex)!) {
        if (taken.has(neighbor) || visited.has(neighbor)) continue;
        visited.add(neighbor);
        const paired = matches.get(neighbor);
        if (!paired || pair(paired, visited)) {
          matches.set(neighbor, vertex);
          return true;
        }
      }
      return false;
    }

    // On a bipartite graph the maximum matching gives the minimum vertex cover.
    // The complement is the largest group of non-adjacent settlement spots.
    for (const vertex of firstSide) {
      if (!taken.has(vertex)) pair(vertex, new Set());
    }
    return remaining - matches.size >= placements - 1;
  });
}
