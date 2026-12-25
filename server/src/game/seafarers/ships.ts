import { seaGeometry, tileEdges } from "../../../../shared/seafarers";
import type { Building, MatchAction } from "../../../../shared/match";
import { cornerPieces } from "../cornerPieces";
import type { CardEffects } from "../cardEffects";
import type { MatchPolicy } from "../matchPolicy";
import type { PlayerRules } from "../playerRules";
import { rulesForPlayer } from "../playerRules";
import { activity, mention } from "../turn/activityLog";
import type { MatchState } from "../turn/turns";
import { checkVictory } from "../scoring/scoring";
import { discoverAlong, mayPlaceNow } from "../building";

// Nobody builds a ship on the sides of the pirate's hex or sails one away from them.
export function pirateSides(state: MatchState) {
  return new Set(state.pirate ? tileEdges(state.pirate).map(({ id }) => id) : []);
}

function occupiedSides(state: MatchState, ignore?: string) {
  const occupied = new Set(state.roads.map(({ edge }) => edge));
  for (const { edge } of state.ships ?? []) if (edge !== ignore) occupied.add(edge);
  return occupied;
}

// Ships extend from the player's own buildings or ships. Another player's piece on a corner closes the route.
export function shipTargets(state: MatchState, ownerId: string, ignore?: string) {
  const { shipEdges } = seaGeometry(state.board);
  const occupied = occupiedSides(state, ignore);
  const blocked = pirateSides(state);
  const buildings = new Set(state.buildings.map(({ vertex }) => vertex));
  const closed = new Set(cornerPieces(state).filter((piece) => piece.ownerId !== ownerId).map(({ vertex }) => vertex));
  const shipEnds = new Set<string>();
  for (const { ownerId: owner, edge } of state.ships ?? []) {
    const side = owner === ownerId && edge !== ignore ? shipEdges.get(edge) : undefined;
    if (side) shipEnds.add(side.from.id).add(side.to.id);
  }
  const connected = (vertex: string) => !closed.has(vertex) && (buildings.has(vertex) || shipEnds.has(vertex));
  return [...shipEdges.values()].filter(({ id, from, to }) =>
    !occupied.has(id) && !blocked.has(id) && (connected(from.id) || connected(to.id))).map(({ id }) => id);
}

// During setup a ship may replace the road beside the settlement just placed.
export function setupShipTargets(state: MatchState, vertex: string) {
  const { shipEdges } = seaGeometry(state.board);
  const occupied = occupiedSides(state);
  const blocked = pirateSides(state);
  return [...shipEdges.values()].filter(({ id, from, to }) =>
    (from.id === vertex || to.id === vertex) && !occupied.has(id) && !blocked.has(id)).map(({ id }) => id);
}

// A ship can sail when it ends a route: one end touches neither the owner's building nor another of
// their ships. Ships built this turn wait for a later turn.
function openShips(state: MatchState, ownerId: string, buildings: ReadonlyMap<string, Building>) {
  const { shipEdges } = seaGeometry(state.board);
  const own = (state.ships ?? []).filter((ship) => ship.ownerId === ownerId);
  const blocked = pirateSides(state);
  const built = new Set(state.shipTurn?.built ?? []);
  return own.filter(({ edge }) => {
    const side = shipEdges.get(edge);
    if (!side || blocked.has(edge) || built.has(edge)) return false;
    return [side.from.id, side.to.id].some((end) => buildings.get(end)?.ownerId !== ownerId &&
      !own.some((other) => {
        const next = other.edge !== edge ? shipEdges.get(other.edge) : undefined;
        return next && (next.from.id === end || next.to.id === end);
      }));
  });
}

export function shipMoveOptions(policy: MatchPolicy, state: MatchState, rules: PlayerRules, ready: boolean) {
  const moves: Record<string, string[]> = {};
  if (!rules.limits.ship || state.setup || state.roadBuildingRemaining || !mayPlaceNow(policy, state, rules.playerId, ready) ||
      (state.shipTurn?.moves ?? 0) >= rules.shipMovesPerTurn) return moves;
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  for (const { edge } of openShips(state, rules.playerId, buildings)) {
    const targets = shipTargets(state, rules.playerId, edge).filter((target) => target !== edge);
    if (targets.length) moves[edge] = targets;
  }
  return moves;
}

export function applyShipMove(policy: MatchPolicy, state: MatchState, ownerId: string,
  action: Extract<MatchAction, { type: "moveShip" }>, now: number): false | CardEffects {
  const rules = rulesForPlayer(state, ownerId);
  if (!shipMoveOptions(policy, state, rules, true)[action.from]?.includes(action.to)) return false;
  const ship = state.ships?.find(({ edge }) => edge === action.from);
  if (!ship) return false;
  ship.edge = action.to;
  state.shipTurn = { built: state.shipTurn?.built ?? [], moves: (state.shipTurn?.moves ?? 0) + 1 };
  activity(state)`${mention(ownerId)} moved a ship.`;
  const payouts = discoverAlong(policy, state, ownerId, seaGeometry(state.board).shipEdges.get(action.to), now);
  checkVictory(state, now);
  state.revision += 1;
  return payouts?.length ? { discoveryPayouts: payouts } : {};
}

export function parseShipAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "moveShip" && "from" in command && typeof command.from === "string" &&
      "to" in command && typeof command.to === "string") {
    return { type: "moveShip", from: command.from, to: command.to };
  }
}
