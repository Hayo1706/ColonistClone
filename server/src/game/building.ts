import { consumeEffect } from "./playerEffects";
import { rulesForPlayer, type PlayerRules, type Purchase } from "./playerRules";
import { activity, mention } from "./turn/activityLog";
import { payResources } from "./resources/resourceBank";
import { boardGraph, tileVertices, type BoardEdge } from "../../../shared/boardGraph";
import { type BoardTile } from "../../../shared/board";
import { buildKinds, canCoverResources, type BuildKind, type BuildOptions, type MatchAction } from "../../../shared/match";
import { addActionTime, advanceSetup, recordSetupSettlement, setupPlacementCount, startOrResumeTurn, type MatchState } from "./turn/turns";
import { setupSettlementTargets } from "./turn/setupSpace";
import { checkVictory } from "./scoring/scoring";
import type { CardEffects } from "./cardEffects";
import { grantStartingResources, grantTileResources } from "./resources/production";
import type { MatchPolicy } from "./matchPolicy";
import { beginResourceChoice } from "./resources/resourceChoice";

function touches(edge: BoardEdge, vertex: string) {
  return edge.from.id === vertex || edge.to.id === vertex;
}

export function buildSupply(state: MatchState, { playerId: ownerId, limits }: PlayerRules) {
  const settlements = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").length;
  const cities = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "city").length;
  const roads = state.roads.filter((r) => r.ownerId === ownerId).length;
  return {
    settlement: Math.max(0, limits.settlement - settlements),
    city: Math.max(0, limits.city - cities),
    road: Math.max(0, limits.road - roads),
  };
}

export type BuildChoices = { options: BuildOptions; canBuyDevelopment: boolean; crowdedCornerTargets?: string[] };

export function buildOptions(policy: MatchPolicy, state: MatchState, rules: PlayerRules, ready: boolean,
  freeRoadsOnly = !!state.roadBuildingRemaining, previewCosts = false): BuildChoices {
  const ownerId = rules.playerId;
  const hand = state.hands[ownerId];
  if (!ready || policy.hooks.holdsPlay(state) || state.developmentPurchase || state.winnerId || state.robberPhase || state.developmentChoice || state.resourceChoicePhase ||
      state.rollDeadline !== undefined ||
      !hand || state.players[state.activeSeat]?.id !== ownerId) {
    return { options: { settlement: [], city: [], road: [] }, canBuyDevelopment: false };
  }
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
  const options: BuildOptions = { settlement: [], city: [], road: [] };
  const inactive = { options, canBuyDevelopment: false };
  const hand = state.hands[ownerId];
  const graph = boardGraph(state.board);
  const { vertices, edges } = graph;
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  const occupiedRoads = new Set(state.roads.map(({ edge }) => edge));
  const vacantVertices = new Set(vertices.keys());
  const fogVertices = new Set(state.board.tiles.filter(({ fogged }) => fogged)
    .flatMap((tile) => tileVertices(tile).map(({ id }) => id)));
  for (const vertex of fogVertices) vacantVertices.delete(vertex);
  const neighbors = new Map<string, number>();
  for (const { from, to } of edges.values()) {
    if (buildings.has(from.id)) neighbors.set(to.id, (neighbors.get(to.id) ?? 0) + 1);
    if (buildings.has(to.id)) neighbors.set(from.id, (neighbors.get(from.id) ?? 0) + 1);
  }
  for (const vertex of buildings.keys()) vacantVertices.delete(vertex);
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
    const kind = policy.hooks.setupPiece(state, ownerId);
    if (state.setup.vertex === null && (kind === "city" || supply.settlement > 0)) {
      const candidates = [...vacantVertices].filter(vertex => !neighbors.has(vertex) &&
        freeRoads.some(edge => touches(edge, vertex)));
      const spaced = setupSettlementTargets(candidates, vertices, edges.values(), setupPlacementCount(state) - index);
      options[kind] = policy.hooks.setupSites(state, {
        rules, graph, candidates, spaced, freeRoadsAt: vertex => freeRoads.filter(edge => touches(edge, vertex)).length,
      });
    }
    if (state.setup.vertex !== null && (supply.road > 0 || policy.hooks.extraSetupRoadDue(state))) {
      const { vertex } = state.setup;
      const atSite = freeRoads.filter((edge) => touches(edge, vertex)).map(({ id }) => id);
      options.road = policy.hooks.setupRoads(state, { playerId: ownerId, free: freeRoads, atSite });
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
  const sites = [...vacantVertices].filter(vertex => ownRoadVertices.has(vertex) && rules.canBuildAt(vertex));
  const spacedSites = sites.filter(vertex => !neighbors.has(vertex));
  if (supply.settlement > 0) {
    options.settlement = sites.filter(vertex =>
      ((neighbors.get(vertex) ?? 0) <= Number(rules.canBuildNextToNeighbor)) && affordable("settlement", vertex));
  }
  if (supply.city > 0) {
    for (const building of state.buildings) {
      const { vertex } = building;
      if (rules.canBuildAt(vertex) && rules.canPlaceCity(vertex, building) && affordable("city", vertex)) options.city.push(vertex);
    }
    for (const vertex of spacedSites) {
      if (rules.canPlaceCity(vertex) && affordable("city", vertex)) options.city.push(vertex);
    }
  }
  if (supply.road > 0) {
    const connected = (vertex: string) => {
      const building = buildings.get(vertex);
      return building ? building.ownerId === ownerId : ownRoadVertices.has(vertex);
    };
    options.road = freeRoads.filter(({ id, from, to }) =>
      (connected(from.id) || connected(to.id)) && (freeRoadsOnly || affordable("road", id))).map(({ id }) => id);
  }
  if (freeRoadsOnly) return { options: { settlement: [], city: [], road: options.road }, canBuyDevelopment: false };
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
    if (kind === "road") effects.discoveryPayouts = payouts;
    else effects.setupPayouts = payouts;
  }
  checkVictory(state, now);
  state.revision += 1;
  return effects;
}

function rewardDiscovery(policy: MatchPolicy, state: MatchState, ownerId: string, discovered: BoardTile[], now: number) {
  if (!discovered.length) return;
  activity(state)`${mention(ownerId)} discovered ${discovered.length} ${discovered.length === 1 ? "tile" : "tiles"}.`;
  const payouts = grantTileResources(policy, state, ownerId, discovered);
  const gold = discovered.filter(({ terrain }) => terrain === "gold").length;
  if (gold) beginResourceChoice(state, { claims: { [ownerId]: gold } }, now);
  return payouts;
}

function place(policy: MatchPolicy, state: MatchState, rules: PlayerRules, kind: BuildKind, target: string, purchase: Purchase, now: number) {
  const ownerId = rules.playerId;
  const discovered: BoardTile[] = [];
  // A settlement or a city placed on an empty site claims that site's port reward.
  let newSite = false;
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
    newSite = !existing;
  }

  if (!state.setup) {
    if (purchase.effect === "roadCrew") {
      if (!state.roadBuildingRemaining || !buildOptions(policy, state, rulesForPlayer(state, ownerId), true, true).options.road.length) {
        state.roadBuildingRemaining = undefined;
        startOrResumeTurn(policy, state, now);
      }
    } else {
      payResources(state.hands[ownerId].resources, purchase.cost);
      addActionTime(state);
    }
    if (newSite) beginResourceChoice(state, rules.ports(policy.ports).settlementChoice(target), now);
    return rewardDiscovery(policy, state, ownerId, discovered, now);
  } else if (kind !== "road") {
    const grantsStartingResources = recordSetupSettlement(state, target);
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
