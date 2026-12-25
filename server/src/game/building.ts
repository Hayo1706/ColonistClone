import { consumeEffect } from "./playerEffects";
import { rulesForPlayer, type PlayerRules, type Purchase } from "./playerRules";
import { activity, mention } from "./turn/activityLog";
import { payResources } from "./resources/resourceBank";
import { boardGraph, tileVertices, type BoardEdge } from "../../../shared/boardGraph";
import { type BoardTile } from "../../../shared/board";
import { buildKinds, canCoverResources, isCity, type BuildKind, type BuildOptions, type MatchAction } from "../../../shared/match";
import { addActionTime, advanceSetup, recordSetupSettlement, setupPlacementCount, startOrResumeTurn, type MatchState } from "./turn/turns";
import { setupSettlementTargets } from "./turn/setupSpace";
import { checkVictory } from "./scoring/scoring";
import { cornerPieces } from "./cornerPieces";
import { waitingForAnswer } from "./turn/pendingSteps";
import type { CardEffects } from "./cardEffects";
import { grantStartingResources, grantTileResources } from "./resources/production";
import type { MatchPolicy } from "./matchPolicy";
import { beginResourceChoice } from "./resources/resourceChoice";
import { seaGeometry } from "../../../shared/seafarers";
import { setupShipTargets, shipTargets } from "./seafarers/ships";
import { mayStartAt, recordHomeIsland } from "./seafarers/islands";

function touches(edge: BoardEdge, vertex: string) {
  return edge.from.id === vertex || edge.to.id === vertex;
}

export function buildSupply(state: MatchState, { playerId: ownerId, limits }: PlayerRules) {
  const settlements = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").length;
  // A castle stays a city piece, so upgrading one does not return a city to the supply.
  const cities = state.buildings.filter((b) => b.ownerId === ownerId && isCity(b)).length;
  const castles = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "castle").length;
  const roads = state.roads.filter((r) => r.ownerId === ownerId).length;
  const ships = state.ships?.filter((s) => s.ownerId === ownerId).length ?? 0;
  return {
    settlement: Math.max(0, limits.settlement - settlements),
    city: Math.max(0, limits.city - cities),
    castle: Math.max(0, limits.castle - castles),
    road: Math.max(0, limits.road - roads),
    ship: Math.max(0, limits.ship - ships),
  };
}

const noPlacements = (): BuildOptions => ({ settlement: [], city: [], castle: [], road: [], ship: [] });

// Whether the player may place or move pieces now: their turn, after the roll, with nothing pending.
export function mayPlaceNow(policy: MatchPolicy, state: MatchState, ownerId: string, ready: boolean) {
  return ready && !policy.hooks.holdsPlay(state) && !state.winnerId && !waitingForAnswer(state) &&
    state.rollDeadline === undefined &&
    !!state.hands[ownerId] && state.players[state.activeSeat]?.id === ownerId;
}

export type BuildChoices = { options: BuildOptions; canBuyDevelopment: boolean; crowdedCornerTargets?: string[] };

export function buildOptions(policy: MatchPolicy, state: MatchState, rules: PlayerRules, ready: boolean,
  freeRoadsOnly = !!state.roadBuildingRemaining, previewCosts = false): BuildChoices {
  if (!mayPlaceNow(policy, state, rules.playerId, ready)) return { options: noPlacements(), canBuyDevelopment: false };
  return placementOptions(policy, state, rules, freeRoadsOnly, previewCosts);
}

export function blockedSettlementVertices(rules: PlayerRules, occupied: Set<string>, edges: Iterable<BoardEdge>) {
  const blocked = new Set(occupied);
  if (rules.requireSettlementGap) {
    for (const { from, to } of edges) {
      if (occupied.has(from.id)) blocked.add(to.id);
      if (occupied.has(to.id)) blocked.add(from.id);
    }
  }
  return blocked;
}

export function placementOptions(policy: MatchPolicy, state: MatchState, rules: PlayerRules, freeRoadsOnly: boolean, previewCosts: boolean): BuildChoices {
  const ownerId = rules.playerId;
  const options = noPlacements();
  const inactive = { options, canBuyDevelopment: false };
  const hand = state.hands[ownerId];
  const graph = boardGraph(state.board);
  const { vertices, edges } = graph;
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  // A side holds either a road or a ship.
  const occupiedRoads = new Set([...state.roads, ...state.ships ?? []].map(({ edge }) => edge));
  const vacantVertices = new Set(vertices.keys());
  const fogVertices = new Set(state.board.tiles.filter(({ fogged }) => fogged)
    .flatMap((tile) => tileVertices(tile).map(({ id }) => id)));
  for (const vertex of fogVertices) vacantVertices.delete(vertex);
  const neighbors = new Map<string, number>();
  for (const { from, to } of edges.values()) {
    if (buildings.has(from.id)) neighbors.set(to.id, (neighbors.get(to.id) ?? 0) + 1);
    if (buildings.has(to.id)) neighbors.set(from.id, (neighbors.get(from.id) ?? 0) + 1);
  }
  const occupants = cornerPieces(state);
  for (const { vertex } of occupants) vacantVertices.delete(vertex);
  const freeRoads = [...edges.values()].filter(({ id }) => !occupiedRoads.has(id));
  const supply = buildSupply(state, rules);
  const affordable = (kind: BuildKind, target: string) =>
    previewCosts || rules.freePlacement(kind, target, buildings.get(target)) ||
    canCoverResources(hand.resources, rules.purchase(kind, target).cost);

  if (state.setup) {
    for (const road of policy.hooks.setupRoadsClaimEnds ? state.roads : []) {
      if (road.ownerId === ownerId) continue;
      const edge = edges.get(road.edge);
      if (edge) {
        vacantVertices.delete(edge.from.id);
        vacantVertices.delete(edge.to.id);
      }
    }
    const { index } = state.setup;
    const kind = policy.hooks.setupPiece(state, ownerId, "settlement");
    if (state.setup.vertex === null && (kind === "city" || supply.settlement > 0)) {
      const candidates = [...vacantVertices].filter(vertex => !neighbors.has(vertex) &&
        freeRoads.some(edge => touches(edge, vertex)) && mayStartAt(state, vertex));
      const spaced = setupSettlementTargets(candidates, vertices, edges.values(), setupPlacementCount(state) - index);
      options[kind] = policy.hooks.setupSites(state, {
        rules, graph, candidates, spaced, freeRoadsAt: vertex => freeRoads.filter(edge => touches(edge, vertex)).length,
      });
    }
    if (state.setup.vertex !== null && (supply.road > 0 || policy.hooks.extraSetupRoadDue(state))) {
      const { vertex } = state.setup;
      const atSite = freeRoads.filter((edge) => touches(edge, vertex)).map(({ id }) => id);
      options.road = policy.hooks.setupRoads(state, { playerId: ownerId, free: freeRoads, atSite });
      if (supply.ship > 0) options.ship = setupShipTargets(state, vertex);
    }
    return inactive;
  }

  const ownRoadVertices = new Set<string>();
  for (const road of state.roads) {
    const edge = edges.get(road.edge);
    if (road.ownerId === ownerId && edge) {
      ownRoadVertices.add(edge.from.id);
      ownRoadVertices.add(edge.to.id);
    }
  }
  // A ship reaches a new coast just as a road reaches a new site.
  const ownRouteVertices = new Set(ownRoadVertices);
  const { shipEdges } = seaGeometry(state.board);
  for (const ship of state.ships ?? []) {
    const edge = ship.ownerId === ownerId ? shipEdges.get(ship.edge) : undefined;
    if (edge) ownRouteVertices.add(edge.from.id).add(edge.to.id);
  }
  const sites = [...vacantVertices].filter(vertex => ownRouteVertices.has(vertex));
  const spacedSites = sites.filter(vertex => !neighbors.has(vertex));
  if (supply.settlement > 0) {
    options.settlement = sites.filter(vertex =>
      ((neighbors.get(vertex) ?? 0) <= Number(rules.canBuildNextToNeighbor)) && affordable("settlement", vertex));
  }
  if (supply.city > 0) {
    for (const building of state.buildings) {
      const { vertex } = building;
      if (rules.canPlaceCity(vertex, building) && affordable("city", vertex)) options.city.push(vertex);
    }
    for (const vertex of spacedSites) {
      if (rules.canPlaceCity(vertex) && affordable("city", vertex)) options.city.push(vertex);
    }
  }
  if (supply.castle > 0) {
    for (const building of state.buildings) {
      if (rules.canPlaceCastle(building) && affordable("castle", building.vertex)) options.castle.push(building.vertex);
    }
  }
  if (supply.road > 0) {
    const closed = new Set(occupants.filter((piece) => piece.ownerId !== ownerId).map(({ vertex }) => vertex));
    const connected = (vertex: string) => !closed.has(vertex) && (buildings.has(vertex) || ownRoadVertices.has(vertex));
    options.road = freeRoads.filter(({ id, from, to }) =>
      (connected(from.id) || connected(to.id)) && (freeRoadsOnly || affordable("road", id))).map(({ id }) => id);
  }
  if (supply.ship > 0) {
    options.ship = shipTargets(state, ownerId).filter((id) => freeRoadsOnly || affordable("ship", id));
  }
  if (freeRoadsOnly) return { options: { ...noPlacements(), road: options.road, ship: options.ship }, canBuyDevelopment: false };
  return {
    options,
    canBuyDevelopment: state.deck.length > 0 && canCoverResources(hand.resources, rules.purchase("development").cost),
    crowdedCornerTargets: rules.canBuildNextToNeighbor ? options.settlement.filter(vertex => neighbors.get(vertex) === 1) : undefined,
  };
}

export function applyBuild(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "build" }>, now: number): false | CardEffects {
  const rules = rulesForPlayer(state, ownerId);
  const { options, crowdedCornerTargets } = buildOptions(policy, state, rules, true);
  const effects: CardEffects = {};
  const { kind, target } = action;
  if (!options[kind].includes(target)) return false;
  const existing = state.buildings.find(building => building.vertex === target);
  const free = rules.freePlacement(kind, target, existing);
  const purchase = free ? { cost: {} } : rules.purchase(kind, target);
  if (purchase.effect && !consumeEffect(state, ownerId, purchase.effect)) return false;
  if (free || kind === "settlement" && crowdedCornerTargets?.includes(target)) policy.hooks.spentPlacement(state, ownerId);
  activity(state)`${mention(ownerId)} built a ${kind}.`;
  const payouts = place(policy, state, rules, kind, target, purchase, now);
  if (payouts?.length) {
    if (kind === "road" || kind === "ship") effects.discoveryPayouts = payouts;
    else effects.setupPayouts = payouts;
  }
  checkVictory(state, now);
  state.revision += 1;
  return effects;
}

function rewardDiscovery(policy: MatchPolicy, state: MatchState, ownerId: string, revealed: BoardTile[], now: number) {
  const discovered = revealed.filter(({ sea }) => !sea);
  if (discovered.length < revealed.length) activity(state)`${mention(ownerId)} found open sea in the fog.`;
  if (!discovered.length) return;
  activity(state)`${mention(ownerId)} discovered ${discovered.length} ${discovered.length === 1 ? "tile" : "tiles"}.`;
  const payouts = grantTileResources(policy, state, ownerId, discovered);
  const gold = discovered.filter(({ terrain }) => terrain === "gold").length;
  if (gold) beginResourceChoice(state, { claims: { [ownerId]: gold } }, now);
  return payouts;
}

function revealAlong(state: MatchState, edge: BoardEdge | undefined) {
  const discovered: BoardTile[] = [];
  for (const tile of state.board.tiles) {
    if (edge && tile.fogged && tileVertices(tile).some(({ id }) => touches(edge, id))) {
      delete tile.fogged;
      discovered.push(tile);
    }
  }
  // Fog that hid open sea becomes water, so ships can sail through it. A new tiles array also
  // refreshes the cached board graph and sea geometry.
  const sea = discovered.filter((tile) => tile.sea);
  if (sea.length) {
    state.board.tiles = state.board.tiles.filter((tile) => !sea.includes(tile));
    state.board.water = [...state.board.water ?? [], ...sea.map(({ q, r }) => ({ q, r }))];
  }
  return discovered;
}

// A road or a ship that reaches fog reveals the tiles there and pays for them.
export function discoverAlong(policy: MatchPolicy, state: MatchState, ownerId: string, edge: BoardEdge | undefined, now: number) {
  return rewardDiscovery(policy, state, ownerId, revealAlong(state, edge), now);
}

function place(policy: MatchPolicy, state: MatchState, rules: PlayerRules, kind: BuildKind, target: string, purchase: Purchase, now: number) {
  const ownerId = rules.playerId;
  let discovered: BoardTile[] = [];
  // A settlement or a city placed on an empty site claims that site's port reward.
  let newSite = false;
  if (kind === "road") {
    state.roads.push({ ownerId, edge: target });
    discovered = revealAlong(state, boardGraph(state.board).edges.get(target));
  } else if (kind === "ship") {
    (state.ships ??= []).push({ ownerId, edge: target });
    if (!state.setup) state.shipTurn = { moves: state.shipTurn?.moves ?? 0, built: [...state.shipTurn?.built ?? [], target] };
    discovered = revealAlong(state, seaGeometry(state.board).shipEdges.get(target));
  } else {
    const existing = state.buildings.find((building) => building.vertex === target);
    if (existing) existing.kind = kind === "castle" ? "castle" : "city";
    else state.buildings.push({ ownerId, vertex: target, kind });
    newSite = !existing;
  }

  if (!state.setup) {
    if (purchase.effect === "roadCrew") {
      const { road, ship } = buildOptions(policy, state, rulesForPlayer(state, ownerId), true, true).options;
      if (!state.roadBuildingRemaining || !road.length && !ship.length) {
        state.roadBuildingRemaining = undefined;
        startOrResumeTurn(policy, state, now);
      }
    } else {
      payResources(state.hands[ownerId].resources, purchase.cost);
      addActionTime(state);
    }
    if (newSite) beginResourceChoice(state, rules.ports(policy.ports).settlementChoice(target), now);
    return rewardDiscovery(policy, state, ownerId, discovered, now);
  } else if (kind !== "road" && kind !== "ship") {
    const grantsStartingResources = recordSetupSettlement(state, target);
    recordHomeIsland(state, ownerId, target);
    if (grantsStartingResources) policy.hooks.afterSetupSettlement(state, ownerId, target);
    const payouts = grantsStartingResources ? grantStartingResources(policy, state, ownerId, target) : undefined;
    const gold = grantsStartingResources ? state.board.tiles.filter((tile) => tile.terrain === "gold" && !tile.fogged &&
      tileVertices(tile).some(({ id }) => id === target)).length : 0;
    beginResourceChoice(state, rules.ports(policy.ports).settlementChoice(target, gold), now);
    return payouts;
  } else {
    const payouts = rewardDiscovery(policy, state, ownerId, discovered, now);
    if (!policy.hooks.afterSetupRoad(state, ownerId)) advanceSetup(policy, state, now);
    return payouts;
  }
}

export function parseBuildAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "build" && "target" in command && typeof command.target === "string" && "kind" in command) {
    const { kind } = command;
    const buildKind = buildKinds.find((candidate) => candidate === kind);
    if (!buildKind) return;
    return { type: "build", kind: buildKind, target: command.target };
  }
}
