import { activity, mention } from "./turn/activityLog";
import { payResources } from "./resources/resourceBank";
import { boardGraph, tileVertices, type BoardEdge } from "../../../shared/boardGraph";
import { type BoardTile } from "../../../shared/board";
import { buildKinds, canAffordBuild, canAffordDevelopment, costs, matchConfig, type BuildKind, type BuildOptions, type MatchAction } from "../../../shared/match";
import { addActionTime, advanceSetup, recordSetupSettlement, setupPlacementCount, startOrResumeTurn, type MatchState } from "./turn/turns";
import { setupSettlementTargets } from "./turn/setupSpace";
import { checkVictory } from "./scoring/scoring";
import type { CardEffects } from "./cardEffects";
import { grantStartingResources, grantTileResources } from "./resources/production";
import { portSettlementReward, type PortRules } from "./ports/portRules";
import { beginResourceChoice } from "./resources/resourceChoice";

function touches(edge: BoardEdge, vertex: string) {
  return edge.from.id === vertex || edge.to.id === vertex;
}

export function buildSupply(state: MatchState, ownerId: string) {
  const { maxSettlements, maxCities, maxRoads } = state.settings;
  const settlements = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").length;
  const cities = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "city").length;
  const roads = state.roads.filter((r) => r.ownerId === ownerId).length;
  return {
    settlement: Math.max(0, (maxSettlements ?? matchConfig.supply.settlement) - settlements),
    city: Math.max(0, (maxCities ?? matchConfig.supply.city) - cities),
    road: Math.max(0, (maxRoads ?? matchConfig.supply.road) - roads),
  };
}

export function buildOptions(state: MatchState, ownerId: string, ready: boolean,
  freeRoadsOnly = !!state.roadBuildingRemaining, previewCosts = false) {
  const hand = state.hands[ownerId];
  if (!ready || state.winnerId || state.robberPhase || state.developmentChoice || state.resourceChoicePhase ||
      state.rollDeadline !== undefined ||
      !hand || state.players[state.activeSeat]?.id !== ownerId) {
    return { options: { settlement: [], city: [], road: [] }, canBuyDevelopment: false };
  }
  return placementOptions(state, ownerId, freeRoadsOnly, previewCosts);
}

export function placementOptions(state: MatchState, ownerId: string, freeRoadsOnly: boolean, previewCosts: boolean) {
  const options: BuildOptions = { settlement: [], city: [], road: [] };
  const inactive = { options, canBuyDevelopment: false };
  const hand = state.hands[ownerId];
  const { vertices, edges } = boardGraph(state.board);
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  const occupiedRoads = new Set(state.roads.map(({ edge }) => edge));
  const vacantVertices = new Set(vertices.keys());
  const fogVertices = new Set(state.board.tiles.filter(({ fogged }) => fogged)
    .flatMap((tile) => tileVertices(tile).map(({ id }) => id)));
  for (const vertex of fogVertices) vacantVertices.delete(vertex);
  for (const { vertex } of state.buildings) vacantVertices.delete(vertex);
  for (const { from, to } of edges.values()) {
    if (buildings.has(from.id)) vacantVertices.delete(to.id);
    if (buildings.has(to.id)) vacantVertices.delete(from.id);
  }
  const freeRoads = [...edges.values()].filter(({ id }) => !occupiedRoads.has(id));
  const supply = buildSupply(state, ownerId);

  if (state.setup) {
    if (state.setup.vertex === null && supply.settlement > 0) {
      const candidates = [...vacantVertices].filter((vertex) => freeRoads.some((edge) => touches(edge, vertex)));
      options.settlement = setupSettlementTargets(candidates, vertices, edges.values(), setupPlacementCount(state) - state.setup.index);
    }
    if (state.setup.vertex !== null && supply.road > 0) {
      const { vertex } = state.setup;
      options.road = freeRoads.filter((edge) => touches(edge, vertex)).map(({ id }) => id);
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
  if (supply.settlement > 0 && (previewCosts || canAffordBuild(hand.resources, "settlement"))) {
    options.settlement = [...vacantVertices].filter((vertex) => ownRoadVertices.has(vertex));
  }
  if (supply.city > 0 && (previewCosts || canAffordBuild(hand.resources, "city"))) {
    options.city = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").map((b) => b.vertex);
  }
  if (supply.road > 0 && (previewCosts || canAffordBuild(hand.resources, "road", freeRoadsOnly ? "road" : undefined))) {
    const connected = (vertex: string) => {
      const building = buildings.get(vertex);
      return building ? building.ownerId === ownerId : ownRoadVertices.has(vertex);
    };
    options.road = freeRoads.filter(({ from, to }) => connected(from.id) || connected(to.id)).map(({ id }) => id);
  }
  if (freeRoadsOnly) return { options: { settlement: [], city: [], road: options.road }, canBuyDevelopment: false };
  return { options, canBuyDevelopment: canAffordDevelopment(hand.resources, state.deck.length) };
}

export function applyBuild(ports: PortRules, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "build" }>, now: number): false | CardEffects {
  const { options } = buildOptions(state, ownerId, true);
  const effects: CardEffects = {};
  const { kind, target } = action;
  if (!options[kind].includes(target)) return false;
  activity(state)`${mention(ownerId)} built a ${kind}.`;
  const payouts = place(ports, state, ownerId, kind, target, now);
  if (payouts?.length) {
    if (kind === "road") effects.discoveryPayouts = payouts;
    else effects.setupPayouts = payouts;
  }
  checkVictory(state, now);
  state.revision += 1;
  return effects;
}

function rewardDiscovery(state: MatchState, ownerId: string, discovered: BoardTile[], now: number) {
  if (!discovered.length) return;
  activity(state)`${mention(ownerId)} discovered ${discovered.length} ${discovered.length === 1 ? "tile" : "tiles"}.`;
  const payouts = grantTileResources(state, ownerId, discovered);
  const gold = discovered.filter(({ terrain }) => terrain === "gold").length;
  if (gold) beginResourceChoice(state, { [ownerId]: gold }, now);
  return payouts;
}

function place(ports: PortRules, state: MatchState, ownerId: string, kind: BuildKind, target: string, now: number) {
  const discovered: BoardTile[] = [];
  if (kind === "road") {
    state.roads.push({ ownerId, edge: target });
    const edge = boardGraph(state.board).edges.get(target);
    for (const tile of state.board.tiles) {
      if (edge && tile.fogged && tileVertices(tile).some(({ id }) => touches(edge, id))) {
        delete tile.fogged;
        discovered.push(tile);
      }
    }
  } else {
    const existing = state.buildings.find((building) => building.vertex === target);
    if (existing) existing.kind = "city";
    else state.buildings.push({ ownerId, vertex: target, kind });
  }

  const portReward = kind === "settlement" ? portSettlementReward(ports, state.board, target) : 0;
  if (!state.setup) {
    if (kind === "road" && state.roadBuildingRemaining) {
      state.roadBuildingRemaining -= 1;
      if (!state.roadBuildingRemaining || !buildOptions(state, ownerId, true, true).options.road.length) {
        state.roadBuildingRemaining = undefined;
        startOrResumeTurn(state, now);
      }
    } else {
      payResources(state.hands[ownerId].resources, costs[kind]);
      addActionTime(state);
    }
    if (portReward) beginResourceChoice(state, { [ownerId]: portReward }, now, "portPriority");
    return rewardDiscovery(state, ownerId, discovered, now);
  } else if (kind === "settlement") {
    const grantsStartingResources = recordSetupSettlement(state, target);
    const payouts = grantsStartingResources ? grantStartingResources(state, ownerId, target) : undefined;
    const gold = grantsStartingResources ? state.board.tiles.filter((tile) => tile.terrain === "gold" && !tile.fogged &&
      tileVertices(tile).some(({ id }) => id === target)).length : 0;
    const source = portReward ? (gold ? "portAndGold" : "portPriority") : undefined;
    if (gold || portReward) beginResourceChoice(state, { [ownerId]: gold + portReward }, now, source);
    return payouts;
  } else {
    const payouts = rewardDiscovery(state, ownerId, discovered, now);
    advanceSetup(state, now);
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
