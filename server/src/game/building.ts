import { boardGraph, tileVertices, type BoardEdge } from "../../../shared/boardGraph";
import { resourceTypes, type BoardTile } from "../../../shared/board";
import { canCoverResources, costs, matchConfig, type BuildKind, type BuildOptions, type MatchAction, type ResourceCounts } from "../../../shared/match";
import { finishTurn, resolvePendingRoll, startOrResumeTurn, turnClockOpen, type MatchState } from "./turns";
import { checkVictory } from "./scoring";
import { chooseRobberVictim, discardForRobber, moveRobber } from "./robber";
import type { CardEffects } from "./cardEffects";
import { playDevelopment, resolveDevelopment } from "./development";
import { applyTrade } from "./trading";
import { grantStartingResources, grantTileResources } from "./production";
import { beginGoldChoice, chooseGold } from "./gold";
import { resetDryStreak } from "./dryStreak";

function touches(edge: BoardEdge, vertex: string) {
  return edge.from.id === vertex || edge.to.id === vertex;
}

function pay(hand: ResourceCounts, cost: ResourceCounts) {
  for (const resource of resourceTypes) {
    if (cost[resource]) hand[resource] = (hand[resource] ?? 0) - cost[resource];
  }
}

export function buildSupply(state: MatchState, ownerId: string) {
  return {
    settlement: matchConfig.supply.settlement - state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").length,
    city: matchConfig.supply.city - state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "city").length,
    road: matchConfig.supply.road - state.roads.filter((r) => r.ownerId === ownerId).length,
  };
}

export function buildOptions(state: MatchState, ownerId: string, ready: boolean,
  freeRoadsOnly = !!state.roadBuildingRemaining, previewCosts = false) {
  const options: BuildOptions = { settlement: [], city: [], road: [] };
  const inactive = { options, canBuyDevelopment: false };
  const hand = state.hands[ownerId];
  if (!ready || state.winnerId || state.robberPhase || state.developmentChoice || state.goldPhase ||
      state.rollDeadline !== undefined ||
      !hand || state.players[state.activeSeat]?.id !== ownerId) return inactive;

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
      options.settlement = [...vacantVertices].filter((vertex) => freeRoads.some((edge) => touches(edge, vertex)));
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
  if (supply.settlement > 0 && (previewCosts || canCoverResources(hand.resources, costs.settlement))) {
    options.settlement = [...vacantVertices].filter((vertex) => ownRoadVertices.has(vertex));
  }
  if (supply.city > 0 && (previewCosts || canCoverResources(hand.resources, costs.city))) {
    options.city = state.buildings.filter((b) => b.ownerId === ownerId && b.kind === "settlement").map((b) => b.vertex);
  }
  if (supply.road > 0 && (freeRoadsOnly || previewCosts || canCoverResources(hand.resources, costs.road))) {
    const connected = (vertex: string) => {
      const building = buildings.get(vertex);
      return building ? building.ownerId === ownerId : ownRoadVertices.has(vertex);
    };
    options.road = freeRoads.filter(({ from, to }) => connected(from.id) || connected(to.id)).map(({ id }) => id);
  }
  if (freeRoadsOnly) return { options: { settlement: [], city: [], road: options.road }, canBuyDevelopment: false };
  return { options, canBuyDevelopment: state.deck.length > 0 && canCoverResources(hand.resources, costs.development) };
}

export function applyMatchAction(
  state: MatchState, ownerId: string, action: Exclude<MatchAction, { type: "newGame" }>, now: number,
  revision = state.revision, ready = true,
): false | CardEffects {
  if (state.winnerId) return false;
  if (action.type === "roll") {
    if (!ready || state.players[state.activeSeat]?.id !== ownerId || state.rollDeadline === undefined || now >= state.rollDeadline) return false;
    resolvePendingRoll(state, now);
    return {};
  }
  if (action.type === "chooseGold") {
    if (!chooseGold(state, ownerId, action.id, action.cards, now)) return false;
    if (ready) startOrResumeTurn(state, now);
    return { goldPayouts: { [ownerId]: action.cards } };
  }
  if (state.goldPhase) return false;
  if (action.type === "bankTrade" || action.type === "offerTrade" || action.type === "replyTrade") {
    const effects = applyTrade(state, ownerId, action, now, revision);
    if (!effects) return false;
    if (effects.trade) {
      resetDryStreak(state, effects.trade.playerId);
      if (effects.trade.otherPlayerId) resetDryStreak(state, effects.trade.otherPlayerId);
    }
    state.revision += 1;
    if (ready) startOrResumeTurn(state, now);
    return effects;
  }
  if (action.type === "discard") {
    if (!discardForRobber(state, ownerId, action.rollId, action.cards, now)) return false;
    state.revision += 1;
    startOrResumeTurn(state, now);
    return { discard: { rollId: action.rollId, players: { [ownerId]: action.cards }, automatic: false } };
  }
  if (state.players[state.activeSeat]?.id !== ownerId) return false;
  if (action.type === "chooseDevelopment") {
    const effects = resolveDevelopment(state, ownerId, action.cards);
    if (!effects) return false;
    if (effects.takeTwo || effects.takeAllMovements?.length) resetDryStreak(state, ownerId);
    state.revision += 1;
    startOrResumeTurn(state, now);
    return effects;
  }
  if (action.type === "moveRobber" || action.type === "chooseRobberVictim") {
    if (state.deadline === null || now >= state.deadline) return false;
    const effects = action.type === "moveRobber" ? moveRobber(state, ownerId, action.target)
      : chooseRobberVictim(state, ownerId, action.playerId);
    if (!effects) return false;
    if (effects.theft) resetDryStreak(state, effects.theft.toPlayerId);
    state.revision += 1;
    startOrResumeTurn(state, now);
    return effects;
  }
  if (state.robberPhase || state.developmentChoice || (!state.setup && !turnClockOpen(state, now))) return false;
  if (state.roadBuildingRemaining && action.type !== "end" && (action.type !== "build" || action.kind !== "road")) return false;
  if (action.type === "playDevelopment") {
    if (!playDevelopment(state, ownerId, action.card, now)) return false;
    if (action.card === "guard") {
      checkVictory(state);
      if (!state.winnerId) startOrResumeTurn(state, now);
    }
    state.revision += 1;
    return {};
  }
  if (action.type === "end") {
    if (state.setup) return false;
    return finishTurn(state, now);
  }

  const { options, canBuyDevelopment } = buildOptions(state, ownerId, true);
  const effects: CardEffects = {};
  if (action.type === "buyDevelopment") {
    const { purchaseId } = action;
    const { bought, purchaseIds } = state.developmentThisTurn;
    if (!canBuyDevelopment || (purchaseId && purchaseIds.includes(purchaseId))) return false;
    const hand = state.hands[ownerId];
    const [card] = state.deck.splice(Math.floor(Math.random() * state.deck.length), 1);
    pay(hand.resources, costs.development);
    hand.development[card] = (hand.development[card] ?? 0) + 1;
    effects.purchase = { playerId: ownerId, card };
    if (purchaseId) purchaseIds.push(purchaseId);
    if (card !== "bonusPoint") {
      bought[card] = (bought[card] ?? 0) + 1;
    }
  } else {
    const { kind, target } = action;
    if (!options[kind].includes(target)) return false;
    const payouts = place(state, ownerId, kind, target, now);
    if (payouts?.length) {
      if (kind === "road") effects.discoveryPayouts = payouts;
      else effects.setupPayouts = payouts;
    }
  }
  checkVictory(state);
  state.revision += 1;
  return effects;
}

function rewardDiscovery(state: MatchState, ownerId: string, discovered: BoardTile[], now: number) {
  if (!discovered.length) return;
  const payouts = grantTileResources(state, ownerId, discovered);
  const gold = discovered.filter(({ terrain }) => terrain === "gold").length;
  if (gold) beginGoldChoice(state, { [ownerId]: gold }, now);
  return payouts;
}

function place(state: MatchState, ownerId: string, kind: BuildKind, target: string, now: number) {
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

  if (!state.setup) {
    if (kind === "road" && state.roadBuildingRemaining) {
      state.roadBuildingRemaining -= 1;
      if (!state.roadBuildingRemaining || !buildOptions(state, ownerId, true, true).options.road.length) {
        state.roadBuildingRemaining = undefined;
        startOrResumeTurn(state, now);
      }
    } else {
      pay(state.hands[ownerId].resources, costs[kind]);
    }
    return rewardDiscovery(state, ownerId, discovered, now);
  } else if (kind === "settlement") {
    state.setup.vertex = target;
    if (state.setup.index >= state.players.length) {
      const payouts = grantStartingResources(state, ownerId, target);
      const gold = state.board.tiles.filter((tile) => tile.terrain === "gold" && !tile.fogged &&
        tileVertices(tile).some(({ id }) => id === target)).length;
      if (gold) beginGoldChoice(state, { [ownerId]: gold }, now);
      return payouts;
    }
  } else {
    const payouts = rewardDiscovery(state, ownerId, discovered, now);
    const next = state.setup.index + 1;
    const seats = state.players.length;
    state.deadline = null;
    state.remainingMs = state.settings.turnSeconds * 1000;
    if (next === 2 * seats) {
      state.setup = null;
      state.activeSeat = 0;
      checkVictory(state);
      if (!state.winnerId) startOrResumeTurn(state, now);
    } else {
      state.setup = { index: next, vertex: null };
      state.activeSeat = next < seats ? next : 2 * seats - next - 1;
      startOrResumeTurn(state, now);
    }
    return payouts;
  }
}

