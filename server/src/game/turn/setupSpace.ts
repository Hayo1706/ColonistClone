import type { BoardEdge, Vertex } from "../../../../shared/boardGraph";

type Adjacency = ReadonlyMap<string, readonly string[]>;

function adjacencyAmong(sites: readonly string[], edges: Iterable<BoardEdge>): Adjacency {
  const adjacent = new Map(sites.map((id) => [id, [] as string[]]));
  for (const { from, to } of edges) {
    const fromNeighbors = adjacent.get(from.id);
    const toNeighbors = adjacent.get(to.id);
    if (!fromNeighbors || !toNeighbors) continue;
    fromNeighbors.push(to.id);
    toNeighbors.push(from.id);
  }
  return adjacent;
}

// On a bipartite graph the maximum matching gives the minimum vertex cover.
// The complement is the largest group of non-adjacent settlement spots.
function largestSpacedGroup(sites: ReadonlySet<string>, adjacent: Adjacency, vertices: ReadonlyMap<string, Vertex>) {
  const matches = new Map<string, string>();
  function pair(vertex: string, visited: Set<string>): boolean {
    for (const neighbor of adjacent.get(vertex) ?? []) {
      if (!sites.has(neighbor) || visited.has(neighbor)) continue;
      visited.add(neighbor);
      const paired = matches.get(neighbor);
      if (!paired || pair(paired, visited)) {
        matches.set(neighbor, vertex);
        return true;
      }
    }
    return false;
  }
  // Hex vertices sit on alternating lattice rows. Every board edge joins the two sets.
  for (const vertex of sites) {
    if ((vertices.get(vertex)!.y - 1) % 3 === 0) pair(vertex, new Set());
  }
  return sites.size - matches.size;
}

export function setupSettlementTargets(
  candidates: string[], vertices: ReadonlyMap<string, Vertex>, edges: Iterable<BoardEdge>, placements: number,
) {
  if (placements <= 1) return candidates;
  const adjacent = adjacencyAmong(candidates, edges);
  // Taking a spot and its at most three neighbors removes at most three spots from any spaced group, so
  // with room for three more than needed every candidate passes and the per-candidate search is skipped.
  if (largestSpacedGroup(new Set(candidates), adjacent, vertices) >= placements + 2) return candidates;
  return candidates.filter((candidate) => {
    const rest = new Set(candidates);
    rest.delete(candidate);
    for (const neighbor of adjacent.get(candidate)!) rest.delete(neighbor);
    return rest.size >= placements - 1 && largestSpacedGroup(rest, adjacent, vertices) >= placements - 1;
  });
}

// A full reservation search can grow exponentially on a crowded board. Past this many steps the
// remaining targets are accepted; a later player left without a safe site gets the setup exception.
const reservationSearchSteps = 400;

// Reserve distinct, mutually spaced sites for the remaining restricted placements.
export function setupTargetsWithRestrictions(
  candidates: string[], targets: string[], vertices: ReadonlyMap<string, Vertex>, edges: ReadonlyMap<string, BoardEdge>,
  remaining: number, restricted: number, allowsRestrictedSite: (site: string) => boolean,
) {
  if (!restricted) return targets;
  const adjacent = adjacencyAmong(candidates, edges.values());
  let steps = 0;

  function withoutSite(sites: string[], site: string) {
    const near = adjacent.get(site) ?? [];
    return sites.filter((other) => other !== site && !near.includes(other));
  }

  function canReserve(sites: string[], restrictedSites: string[], count: number): boolean {
    steps += 1;
    if (steps > reservationSearchSteps) return true;
    const total = remaining - (restricted - count);
    if (!count) return total <= 0 || largestSpacedGroup(new Set(sites), adjacent, vertices) >= total;
    for (let index = 0; index <= restrictedSites.length - count; index += 1) {
      const site = restrictedSites[index];
      const available = withoutSite(sites, site);
      if (available.length < total - 1) continue;
      const next = withoutSite(restrictedSites.slice(index + 1), site);
      if (canReserve(available, next, count - 1)) return true;
    }
    return false;
  }

  return targets.filter((candidate) => {
    const sites = withoutSite(candidates, candidate);
    return canReserve(sites, sites.filter(allowsRestrictedSite), restricted);
  });
}
