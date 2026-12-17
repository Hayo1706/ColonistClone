import { copiesPerResource, diceCombinations, resourceTypes, samePosition, type BoardTile } from "../../../shared/board";
import { boatVertices, boardGraph, tileVertices } from "../../../shared/boardGraph";
import { costs, isMatchBot, resourceCount, type MatchAction, type ResourceCounts } from "../../../shared/match";
import { canTradeWithBank, isTradeRecipient } from "../../../shared/trading";
import { buildOptions, placementOptions } from "./building";
import { developmentAvailabilityFor, developmentStepFor } from "./development";
import { portBenefitsFor, portSettlementReward, portTradeRate, type PortRules } from "./ports/portRules";
import { resourceBank } from "./resources/resourceBank";
import { resourceChoiceFor } from "./resources/resourceChoice";
import { robberStepFor } from "./robber";
import { score } from "./scoring/scoring";
import { tradingOpen } from "./trading";
import { canRoll, turnClockOpen, type MatchState } from "./turn/turns";

type BotAction = Exclude<MatchAction, { type: "newGame" | "updateGameSetup" }>;

function randomItem<T>(items: readonly T[]): T | undefined {
  return items[Math.floor(Math.random() * items.length)];
}

export function botActionDelay(type: BotAction["type"]) {
  const [minimum, maximum] = type === "roll" ? [650, 1550] : [1150, 3400];
  return minimum + Math.floor(Math.random() * (maximum - minimum + 1));
}

function bestItem<T>(items: readonly T[], value: (item: T) => number): T | undefined {
  let best: T | undefined;
  let highest = -Infinity;
  for (const item of items) {
    const points = value(item);
    if (points > highest) {
      best = item;
      highest = points;
    }
  }
  return best;
}

function missing(hand: ResourceCounts, cost: ResourceCounts) {
  return resourceTypes.reduce((total, type) => total + Math.max(0, (cost[type] ?? 0) - (hand[type] ?? 0)), 0);
}

function buildingGoals(state: MatchState, playerId: string) {
  if (state.setup) return [];
  const { settlement, city } = placementOptions(state, playerId, false, true).options;
  return [...(settlement.length ? [costs.settlement] : []), ...(city.length ? [costs.city] : [])];
}

function chooseCards(available: ResourceCounts, count: number, hand: ResourceCounts,
  goals: ResourceCounts[], discard = false, random = false): ResourceCounts {
  const remaining = { ...available };
  const planned = { ...hand };
  const cards: ResourceCounts = {};
  const candidates = goals.length ? goals : [costs.settlement, costs.city, costs.development, costs.road];
  const goal = bestItem(candidates, (cost) => {
    const deficit = missing(hand, cost);
    if (discard) return -(deficit + Number(cost === costs.road));
    const obtainable = resourceTypes.reduce((total, type) =>
      total + Math.min(Math.max(0, (cost[type] ?? 0) - (hand[type] ?? 0)), available[type] ?? 0), 0);
    if (!obtainable) return -100;
    return -2 * (deficit - Math.min(count, obtainable)) - deficit - Number(cost === costs.road);
  });
  for (let i = 0; i < count; i += 1) {
    const options = resourceTypes.filter((type) => (remaining[type] ?? 0) > 0);
    const resource = random ? randomItem(options) : bestItem(options, (type) => {
      const owned = planned[type] ?? 0;
      const needed = goal?.[type] ?? 0;
      return discard ? owned - needed * 2 : (needed > owned ? 5 : 0) - owned;
    });
    if (!resource) break;
    remaining[resource] = (remaining[resource] ?? 0) - 1;
    planned[resource] = (planned[resource] ?? 0) + (discard ? -1 : 1);
    cards[resource] = (cards[resource] ?? 0) + 1;
  }
  return cards;
}

function bankTradeForBuild(ports: PortRules, state: MatchState, playerId: string, bank: ResourceCounts, goals: ResourceCounts[]) {
  const hand = state.hands[playerId].resources;
  const { rates } = portBenefitsFor(ports, state, playerId);
  const trades = goals.flatMap((cost) => {
    if (missing(hand, cost) !== 1) return [];
    const needed = resourceTypes.find((type) => (hand[type] ?? 0) < (cost[type] ?? 0));
    if (!needed || !bank[needed]) return [];
    return resourceTypes.flatMap((type) => rates[type].flatMap((rate) => {
      const spare = (hand[type] ?? 0) - (cost[type] ?? 0);
      if (type === needed || spare < rate.give) return [];
      const give = { [type]: rate.give };
      const receive = { [needed]: Math.min(rate.receive, bank[needed] ?? 0) };
      if (!canTradeWithBank(hand, give, receive, bank, rates)) return [];
      return [{ give, receive, value: 10 * (rate.receive - rate.give) + spare }];
    }));
  });
  const trade = bestItem(trades, ({ value }) => value);
  return trade && { type: "bankTrade" as const, give: trade.give, receive: trade.receive };
}

function takeAllResource(hand: ResourceCounts, bank: ResourceCounts, goals: ResourceCounts[]) {
  const choices = resourceTypes.map((type) => {
    const count = Math.max(0, copiesPerResource - (bank[type] ?? 0) - (hand[type] ?? 0));
    const progress = goals.map((cost) => {
      const before = missing(hand, cost);
      const after = missing({ ...hand, [type]: (hand[type] ?? 0) + count }, cost);
      return { added: before - after, completes: before > 0 && after === 0 };
    });
    const completes = progress.some((goal) => goal.completes);
    return { type, count, completes, value: count + Math.max(0, ...progress.map(({ added }) => added)) + Number(completes) * 2 };
  });
  return bestItem(choices, ({ value }) => value);
}

function production(tile: BoardTile) {
  return !tile.fogged && tile.productionNumber ? diceCombinations(tile.productionNumber) : 0;
}

function buildAction(ports: PortRules, state: MatchState, playerId: string, build: ReturnType<typeof buildOptions>): BotAction | undefined {
  const { settlement, city, road } = build.options;
  if (!settlement.length && !city.length && !road.length) return;
  const { edges } = boardGraph(state.board);
  const tilesByVertex = new Map<string, BoardTile[]>();
  for (const tile of state.board.tiles) {
    for (const { id } of tileVertices(tile)) {
      const adjacent = tilesByVertex.get(id) ?? [];
      adjacent.push(tile);
      tilesByVertex.set(id, adjacent);
    }
  }
  const ownBuildings = state.buildings.filter(({ ownerId }) => ownerId === playerId);
  const ownTiles = new Set(ownBuildings.flatMap(({ vertex }) => tilesByVertex.get(vertex) ?? []).filter(production));
  const ownTypes = new Set([...ownTiles].map(({ terrain }) => terrain));
  const { rates } = portBenefitsFor(ports, state, playerId);
  const portBonus = (vertex: string, kind: "settlement" | "city") => {
    let bonus = 0;
    for (const boat of state.board.boats ?? []) {
      if (!boatVertices(boat).some(({ id }) => id === vertex)) continue;
      const { give, receive } = portTradeRate(ports, boat, kind);
      const resources = boat.resource === "any" ? resourceTypes : [boat.resource];
      for (const resource of resources) {
        const current = Math.min(...rates[resource].map((rate) => rate.give / rate.receive));
        const improvement = current - give / receive;
        const useful = boat.resource === "any" || ownTypes.has(resource) ||
          tilesByVertex.get(vertex)?.some((tile) => tile.terrain === resource && production(tile) > 0);
        bonus = Math.max(bonus, improvement * (useful ? 2 : 1));
      }
    }
    return bonus + (kind === "settlement" ? portSettlementReward(ports, state.board, vertex) : 0);
  };
  const vertexValue = (vertex: string, diversify: boolean) => {
    const tiles = (tilesByVertex.get(vertex) ?? []).filter(production);
    return tiles.reduce((total, tile) => total + production(tile), 0) +
      portBonus(vertex, diversify ? "settlement" : "city") +
      (diversify ? new Set(tiles.map(({ terrain }) => terrain).filter((type) => !ownTypes.has(type))).size * 2 : 0);
  };
  const site = bestItem(settlement, (vertex) => vertexValue(vertex, true));
  if (site) return { type: "build", kind: "settlement", target: site };
  const upgrade = bestItem(city, (vertex) => vertexValue(vertex, false));
  if (upgrade) return { type: "build", kind: "city", target: upgrade };

  const builtVertices = new Set(state.buildings.map(({ vertex }) => vertex));
  const blocked = new Set(builtVertices);
  const connected = new Set<string>();
  const occupied = new Set(state.roads.map(({ edge }) => edge));
  const ownRoads = new Set(state.roads.filter(({ ownerId }) => ownerId === playerId).map(({ edge }) => edge));
  for (const { id, from, to } of edges.values()) {
    if (builtVertices.has(from.id)) blocked.add(to.id);
    if (builtVertices.has(to.id)) blocked.add(from.id);
    if (ownRoads.has(id)) {
      connected.add(from.id);
      connected.add(to.id);
    }
  }
  const siteValue = (vertex: string) => blocked.has(vertex) || connected.has(vertex) ||
    tilesByVertex.get(vertex)?.some(({ fogged }) => fogged) ? 0 : vertexValue(vertex, true);
  const roadValue = (id: string) => {
    const edge = edges.get(id);
    if (!edge) return 0;
    let value = 0;
    for (const end of [edge.from.id, edge.to.id]) {
      const immediateSite = siteValue(end);
      if (immediateSite > 0) value = Math.max(value, immediateSite + 10);
      if (connected.has(end) || builtVertices.has(end)) continue;
      for (const next of edges.values()) {
        if (next.id === id || occupied.has(next.id)) continue;
        if (next.from.id === end) value = Math.max(value, siteValue(next.to.id) / 2);
        if (next.to.id === end) value = Math.max(value, siteValue(next.from.id) / 2);
      }
    }
    return value;
  };
  const target = bestItem(road, roadValue);
  if (target && (state.setup || state.roadBuildingRemaining || roadValue(target) > 0)) {
    return { type: "build", kind: "road", target };
  }
}

export function playtestBotAction(ports: PortRules, state: MatchState, now: number, random = false): { playerId: string; action: BotAction } | undefined {
  if (state.awaitingNewGame || state.winnerId) return;
  const bank = resourceBank(state);

  for (const { id } of state.players) {
    if (!isMatchBot(id)) continue;
    const discard = robberStepFor(state, id);
    if (discard?.type === "discard" && discard.required && now < discard.deadline) {
      const hand = state.hands[id].resources;
      return { playerId: id, action: { type: "discard", rollId: discard.rollId,
        cards: chooseCards(hand, discard.required, hand, random ? [] : buildingGoals(state, id), true, random) } };
    }
    const choice = resourceChoiceFor(state, id, bank);
    if (choice?.required && now < choice.deadline) {
      return { playerId: id, action: { type: "chooseResources", id: choice.id,
        cards: chooseCards(bank, choice.required, state.hands[id].resources, random ? [] : buildingGoals(state, id), false, random) } };
    }
    const offer = state.tradeOffers.find((offer) => isTradeRecipient(offer, id) && !offer.responses[id] &&
      (offer.expiresAt === undefined || now < offer.expiresAt));
    if (offer) return { playerId: id, action: { type: "replyTrade", offerId: offer.id, reply: "decline" } };
  }

  const playerId = state.players[state.activeSeat]?.id;
  if (!playerId || !isMatchBot(playerId)) return;
  if (canRoll(state, playerId, now, true)) return { playerId, action: { type: "roll" } };
  const development = developmentStepFor(state, playerId, bank);
  if (development?.type === "choose") {
    const hand = state.hands[playerId].resources;
    const goals = random ? [] : buildingGoals(state, playerId);
    const cards = development.card === "harvest"
      ? chooseCards(bank, development.required, hand, goals, false, random)
      : { [(random ? randomItem(resourceTypes) : takeAllResource(hand, bank, goals)?.type) ?? resourceTypes[0]]: 1 };
    return { playerId, action: { type: "chooseDevelopment", cards } };
  }
  if (state.rollDeadline !== undefined || state.resourceChoicePhase || !turnClockOpen(state, now)) return;
  const robber = robberStepFor(state, playerId);
  if (robber?.type === "move") {
    const target = random ? randomItem(robber.targets) : bestItem(robber.targets, (position) => {
      const tile = state.board.tiles.find((tile) => samePosition(tile, position));
      const vertices = new Set(tileVertices(position).map(({ id }) => id));
      const neighbors = state.buildings.filter(({ vertex }) => vertices.has(vertex));
      return neighbors.reduce((total, { ownerId, kind }) => {
        const weight = ownerId === playerId ? -2 : 1 + score(state, ownerId, false) / 10;
        return total + weight * (kind === "city" ? 2 : 1) * (tile ? production(tile) : 0);
      }, 0) + Number(neighbors.some(({ ownerId }) => ownerId !== playerId && resourceCount(state.hands[ownerId].resources) > 0));
    });
    return target && { playerId, action: { type: "moveRobber", target } };
  }
  if (robber?.type === "victim") {
    const victim = random ? randomItem(robber.playerIds) : bestItem(robber.playerIds, (id) => score(state, id, false));
    return victim ? { playerId, action: { type: "chooseRobberVictim", playerId: victim } } : undefined;
  }
  if (state.robberPhase || state.developmentChoice) return;

  const build = buildOptions(state, playerId, true);
  if (random) {
    const actions: BotAction[] = (["settlement", "city", "road"] as const).flatMap((kind) =>
      build.options[kind].map((target) => ({ type: "build" as const, kind, target })));
    if (build.canBuyDevelopment) actions.push({ type: "buyDevelopment" });
    if (!state.setup) actions.push({ type: "end" });
    const action = randomItem(actions);
    return action && { playerId, action };
  }
  const action = buildAction(ports, state, playerId, build);
  if (state.setup || action?.type === "build" && action.kind !== "road" || state.roadBuildingRemaining) {
    return action && { playerId, action };
  }
  const goals = buildingGoals(state, playerId);
  if (goals.length && tradingOpen(state, now)) {
    const trade = bankTradeForBuild(ports, state, playerId, bank, goals);
    if (trade) return { playerId, action: trade };
  }
  const availability = developmentAvailabilityFor(state, playerId, now, true, bank);
  if (availability.tradeControl === "ready") {
    const hand = state.hands[playerId].resources;
    const pick = takeAllResource(hand, bank, goals);
    if (pick && (pick.count >= 2 || pick.completes)) {
      return { playerId, action: { type: "playDevelopment", card: "tradeControl" } };
    }
  }
  const card = (["harvest", "roadCrew", "guard"] as const).find((card) => availability[card] === "ready");
  if (card) return { playerId, action: { type: "playDevelopment", card } };
  // Roads and development cards consume resources needed to settle a site already within reach.
  if ((action || build.canBuyDevelopment) && goals.includes(costs.settlement)) {
    return { playerId, action: { type: "end" } };
  }
  return { playerId, action: action ?? (build.canBuyDevelopment ? { type: "buyDevelopment" } : { type: "end" }) };
}
