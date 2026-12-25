import { awardMinimums } from "../../../../shared/match";
import { playerLongestRoadPath } from "../../../../shared/longestRoad";
import { seaGeometry } from "../../../../shared/seafarers";
import { pirateSides } from "../seafarers/ships";
import { buildSupply } from "../building";
import type { BotContext, Link } from "./botContext";
import { settlementValue } from "./siteValues";

export type RoutePiece = "road" | "ship";
// A road or ship to build now, valued by the best settlement site or fog it leads to.
export type Route = { piece: RoutePiece; edge: string; value: number; distance: number; target?: string };

// How many pieces ahead a route looks. Ships reach farther, since open sea is rarely claimed first.
const routeLength = { road: 4, ship: 7 } as const;

// Whether a settlement could stand at the vertex once a route reaches it.
export function openSite(ctx: BotContext, vertex: string) {
  if (ctx.pieceAt.has(vertex) || ctx.fogVertices.has(vertex) || !ctx.graph.vertices.has(vertex)) return false;
  return !(ctx.landLinks.get(vertex) ?? []).some(({ vertex: next }) => ctx.buildingAt.has(next));
}

function fogTilesAt(ctx: BotContext, vertex: string) {
  return (ctx.tilesByVertex.get(vertex) ?? []).filter(({ fogged }) => fogged).length;
}

// Searches outward from a candidate piece for the best site it leads toward.
function routeValue(ctx: BotContext, piece: RoutePiece, edge: string, ends: string[], blockedEdges: ReadonlySet<string>) {
  const linksFor: ReadonlyMap<string, Link[]> = piece === "road" ? ctx.landLinks : ctx.shipLinks;
  const settlementsLeft = buildSupply(ctx.state, ctx.rules).settlement > 0;
  let best = 0;
  let target: string | undefined;
  let distance = 1;
  const seen = new Set<string>(ends);
  let frontier = ends.filter((vertex) => {
    const piece = ctx.pieceAt.get(vertex);
    return !piece || piece.ownerId === ctx.playerId;
  });
  const seenFog = new Set<string>();
  // Each further piece makes the goal less certain and slower to reach.
  const decay = piece === "road" ? ctx.weights.roadDecay : ctx.weights.shipDecay;
  for (let depth = 1; depth <= routeLength[piece] && frontier.length; depth += 1) {
    const discount = decay ** (depth - 1);
    const next: string[] = [];
    for (const vertex of frontier) {
      if (settlementsLeft && openSite(ctx, vertex)) {
        const value = (ctx.weights.point + settlementValue(ctx, vertex)) * discount;
        if (value > best) {
          best = value;
          target = vertex;
          distance = depth;
        }
      }
      // Revealing fog pays for the tiles found and opens new ground.
      if (!seenFog.has(vertex)) {
        seenFog.add(vertex);
        const fog = fogTilesAt(ctx, vertex);
        if (fog && fog * ctx.weights.fogDiscovery * discount > best) {
          best = fog * ctx.weights.fogDiscovery * discount;
          target = undefined;
          distance = depth;
        }
      }
      if (depth === routeLength[piece]) continue;
      const standing = ctx.pieceAt.get(vertex);
      if (standing && standing.ownerId !== ctx.playerId) continue;
      for (const link of linksFor.get(vertex) ?? []) {
        if (link.edge === edge || ctx.occupiedEdges.has(link.edge) || blockedEdges.has(link.edge) || seen.has(link.vertex)) continue;
        seen.add(link.vertex);
        next.push(link.vertex);
      }
    }
    frontier = next;
  }
  return { value: best, target, distance };
}

function networkVertices(ctx: BotContext, piece: RoutePiece) {
  const connected = new Set<string>();
  const pieces = piece === "road" ? ctx.state.roads : ctx.state.ships ?? [];
  const edges = piece === "road" ? ctx.graph.edges : seaGeometry(ctx.state.board).shipEdges;
  for (const { ownerId, edge } of pieces) {
    const side = ownerId === ctx.playerId ? edges.get(edge) : undefined;
    if (side) connected.add(side.from.id).add(side.to.id);
  }
  for (const { ownerId, vertex } of ctx.state.buildings) if (ownerId === ctx.playerId) connected.add(vertex);
  return connected;
}

// Values each legal road or ship by where it leads. During setup, from tells which end is the new settlement.
export function planRoutes(ctx: BotContext, piece: RoutePiece, options: readonly string[]): Route[] {
  if (!options.length) return [];
  const edges = piece === "road" ? ctx.graph.edges : seaGeometry(ctx.state.board).shipEdges;
  const connected = networkVertices(ctx, piece);
  const blocked = piece === "ship" ? pirateSides(ctx.state) : new Set<string>();
  return options.flatMap((id) => {
    const side = edges.get(id);
    if (!side) return [];
    const ends = [side.from.id, side.to.id];
    const fresh = ends.filter((vertex) => !connected.has(vertex));
    const { value, target, distance } = routeValue(ctx, piece, id, fresh.length ? fresh : ends, blocked);
    return [{ piece, edge: id, value, distance, target }];
  });
}

// A road that wins or keeps Longest Road, worth the award's points.
export function longestRoadRoute(ctx: BotContext, roadOptions: readonly string[]): Route | undefined {
  const points = ctx.rules.longestRoadPoints;
  if (!points || !roadOptions.length) return;
  const { state, playerId } = ctx;
  const edges = state.ships ? seaGeometry(state.board).routeEdges : ctx.graph.edges;
  const pieces = [...ctx.pieceAt.values()];
  const length = (roads = state.roads) => playerLongestRoadPath(playerId, roads, state.buildings, edges, undefined, state.ships, pieces).length;
  const mine = length();
  const holder = state.awardHolders.longestRoad;
  let rival = awardMinimums.longestRoad - 1;
  for (const { id } of state.players) {
    if (id === playerId) continue;
    const theirs = playerLongestRoadPath(id, state.roads, state.buildings, edges, undefined, state.ships, pieces).length;
    rival = Math.max(rival, theirs);
  }
  const held = holder === playerId;
  // Roads needed to take the award, or to stay ahead when a rival is one road away.
  const short = held ? (rival + 1 >= mine ? 1 : 0) : rival + 1 - mine;
  if (short <= 0 || short > 2) return;
  let best: Route | undefined;
  for (const edge of roadOptions) {
    const longer = length([...state.roads, { ownerId: playerId, edge }]);
    if (longer <= mine) continue;
    const value = points * ctx.weights.point * (held ? ctx.weights.keepLongestRoad : ctx.weights.takeLongestRoad) / short;
    if (!best || value > best.value) best = { piece: "road", edge, value, distance: short };
  }
  return best;
}

// How much a ship on the side is worth as the open end of a route. ignore names a ship about to move.
export function shipEndValue(ctx: BotContext, edge: string, ignore?: string) {
  const side = seaGeometry(ctx.state.board).shipEdges.get(edge);
  if (!side) return 0;
  const connected = new Set<string>();
  for (const { ownerId, edge: other } of ctx.state.ships ?? []) {
    if (ownerId !== ctx.playerId || other === edge || other === ignore) continue;
    const ship = seaGeometry(ctx.state.board).shipEdges.get(other);
    if (ship) connected.add(ship.from.id).add(ship.to.id);
  }
  for (const { ownerId, vertex } of ctx.state.buildings) if (ownerId === ctx.playerId) connected.add(vertex);
  const ends = [side.from.id, side.to.id].filter((vertex) => !connected.has(vertex));
  const blocked = new Set(pirateSides(ctx.state));
  if (ignore) blocked.add(ignore);
  return routeValue(ctx, "ship", edge, ends.length ? ends : [side.from.id, side.to.id], blocked).value;
}
