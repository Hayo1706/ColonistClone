import { diceCombinations, resources, resourceTypes, samePosition, type BoardTile, type Resource } from "../../../../shared/board";
import { cardTypes, isResource, type Card } from "../../../../shared/cards";
import { boardGraph, tileVertices, type BoardGraph } from "../../../../shared/boardGraph";
import { islandAt, seaGeometry } from "../../../../shared/seafarers";
import { developmentDeckCounts, type Building, type CardCounts, type CornerPiece } from "../../../../shared/match";
import { rulesForPlayer, type PlayerRules } from "../playerRules";
import type { MatchPolicy } from "../matchPolicy";
import type { MatchState } from "../turn/turns";
import { cornerPieces } from "../cornerPieces";
import { score } from "../scoring/scoring";
import { resourceBank } from "../resources/resourceBank";
import { seafarersEnabled } from "../seafarers/seafarersMatch";
import { botProfileFor, type BotProfile } from "./botProfiles";
import { botWeightsFor, type BotWeights } from "./botWeights";


export type Link = { edge: string; vertex: string };

// What a bot knows about the board and its own position, worked out once per decision.
export type BotContext = {
  policy: MatchPolicy;
  state: MatchState;
  rules: PlayerRules;
  playerId: string;
  profile: BotProfile;
  weights: BotWeights;
  random: () => number;
  graph: BoardGraph;
  landLinks: ReadonlyMap<string, Link[]>;
  // Sea sides, in Seafarers games only.
  shipLinks: ReadonlyMap<string, Link[]>;
  tilesByVertex: ReadonlyMap<string, BoardTile[]>;
  buildingAt: ReadonlyMap<string, Building>;
  // Whatever stands on each corner, buildings included.
  pieceAt: ReadonlyMap<string, CornerPiece>;
  // Sides that hold a road or a ship.
  occupiedEdges: ReadonlySet<string>;
  fogVertices: ReadonlySet<string>;
  hand: CardCounts;
  bank: Record<Card, number>;
  // How much rarer than average each card is on this board.
  scarcity: Record<Card, number>;
  // How much the bot wants each card right now.
  need: Record<Card, number>;
  // The bot's own production per card, in pips, and its gold production.
  income: Record<Card, number>;
  goldIncome: number;
  // Cards the bot expects to collect in one round of turns.
  cardsPerRound: number;
  points: number;
  // The best public score among the other players, and who holds it.
  leaderId?: string;
  leaderPoints: number;
  seafarers: boolean;
  // Islands the bot has settled or started on, which pay no further island bonus.
  settledIslands: ReadonlySet<number>;
  memo: Map<string, number>;
  // Points as far as the bot can tell: exact for itself, public points plus likely hidden point cards for others.
  pointsOf: (playerId: string) => number;
  // The chance that a development card the bot has not seen is a Victory Point card.
  pointCardOdds: number;
  // Best bank rate per card, filled in on first use.
  bankRates?: Record<Card, number>;
  // Open sites by production, best first, filled in on first use during setup.
  rankedSites?: string[];
  // Open sites the leader can reach within two roads, with their production, filled in on first use.
  leaderSites?: Map<string, number>;
};

function links(edges: Iterable<{ id: string; from: { id: string }; to: { id: string } }>) {
  const linked = new Map<string, Link[]>();
  for (const { id, from, to } of edges) {
    (linked.get(from.id) ?? linked.set(from.id, []).get(from.id)!).push({ edge: id, vertex: to.id });
    (linked.get(to.id) ?? linked.set(to.id, []).get(to.id)!).push({ edge: id, vertex: from.id });
  }
  return linked;
}

export function tilePips(tile: BoardTile) {
  return !tile.fogged && tile.productionNumber ? diceCombinations(tile.productionNumber) : 0;
}

export function tileResource(tile: BoardTile): Resource | undefined {
  return tile.terrain in resources ? tile.terrain as Resource : undefined;
}

export function createBotContext(policy: MatchPolicy, state: MatchState, playerId: string, random: () => number): BotContext {
  const rules = rulesForPlayer(state, playerId);
  const weights = botWeightsFor(playerId);
  const graph = boardGraph(state.board);
  const seafarers = seafarersEnabled(state.settings) && !!state.ships;
  const tilesByVertex = new Map<string, BoardTile[]>();
  const fogVertices = new Set<string>();
  const boardPips = Object.fromEntries(resourceTypes.map((type) => [type, 0])) as Record<Resource, number>;
  for (const tile of state.board.tiles) {
    for (const { id } of tileVertices(tile)) {
      (tilesByVertex.get(id) ?? tilesByVertex.set(id, []).get(id)!).push(tile);
      if (tile.fogged) fogVertices.add(id);
    }
    const resource = tileResource(tile);
    if (resource) boardPips[resource] += tilePips(tile);
  }
  const average = resourceTypes.reduce((total, type) => total + boardPips[type], 0) / resourceTypes.length || 1;
  const scarcity = Object.fromEntries(cardTypes.map((type) => [type,
    isResource(type) && boardPips[type] ? Math.min(1.6, Math.max(0.75, average / boardPips[type])) : 1.7])) as Record<Card, number>;

  const buildingAt = new Map(state.buildings.map((building) => [building.vertex, building]));
  const income = Object.fromEntries(cardTypes.map((type) => [type, 0])) as Record<Card, number>;
  let goldIncome = 0;
  const own = state.buildings.filter(({ ownerId }) => ownerId === playerId);
  for (const building of own) {
    for (const tile of tilesByVertex.get(building.vertex) ?? []) {
      const pips = tilePips(tile);
      const reach = samePosition(tile, state.robber) ? 0.3 : 1;
      const resource = tileResource(tile);
      if (resource) {
        for (const { card, count } of rules.producedCards({ building, tile, resource })) income[card] += pips * count * reach;
      } else if (tile.terrain === "gold") goldIncome += pips * rules.production({ building, tile }) * reach;
    }
  }
  const totalIncome = cardTypes.reduce((total, type) => total + income[type], goldIncome);
  const settlements = own.filter(({ kind }) => kind === "settlement").length;
  const cities = own.length - settlements;
  // Early on a bot wants wood and brick to spread out. Once it holds cities, grain and ore matter more.
  const expanding = cities === 0 || settlements + cities < 4;
  const need = Object.fromEntries(cardTypes.map((type) => {
    // A resource the bot does not produce at all is worth more to it.
    let weight = income[type] > 0 || goldIncome > 0 ? 1 : weights.missingResource;
    if (expanding && (type === "lumber" || type === "brick")) weight *= weights.expandResource;
    if (!expanding && (type === "ore" || type === "grain")) weight *= weights.cityResource;
    return [type, weight];
  })) as Record<Card, number>;

  // Other players' Victory Point cards are hidden, but how many development cards they hold is not. Every
  // point card the bot does not hold is in the deck or in another hand, which gives the odds for each card.
  const ownPointCards = state.hands[playerId].development.bonusPoint ?? 0;
  const heldBy = (id: string) => Object.values(state.hands[id].development).reduce((total, count) => total + (count ?? 0), 0);
  const unseen = state.deck.length + state.players.reduce((total, { id }) => total + (id === playerId ? 0 : heldBy(id)), 0);
  const pointCardOdds = unseen ? Math.max(0, developmentDeckCounts.bonusPoint - ownPointCards) / unseen : 0;
  const pointsCache = new Map<string, number>();
  const pointsOf = (id: string) => {
    if (id === playerId) return score(state, id, true);
    let points = pointsCache.get(id);
    if (points === undefined) {
      points = score(state, id, false) + heldBy(id) * pointCardOdds * weights.hiddenPoints;
      pointsCache.set(id, points);
    }
    return points;
  };

  let leaderId: string | undefined;
  let leaderPoints = -1;
  for (const { id } of state.players) {
    if (id === playerId) continue;
    const points = pointsOf(id);
    if (points > leaderPoints) {
      leaderPoints = points;
      leaderId = id;
    }
  }
  const settledIslands = new Set<number>(state.homeIslands?.[playerId] ?? []);
  if (seafarers) {
    for (const { vertex } of own) {
      const island = islandAt(state.board, vertex);
      if (island !== undefined) settledIslands.add(island);
    }
  }

  return {
    policy, state, rules, playerId, profile: botProfileFor(state, playerId), weights, random, graph,
    landLinks: links(graph.edges.values()),
    shipLinks: seafarers ? links(seaGeometry(state.board).shipEdges.values()) : new Map(),
    tilesByVertex, buildingAt,
    pieceAt: new Map(cornerPieces(state).map((piece) => [piece.vertex, piece])),
    occupiedEdges: new Set([...state.roads, ...state.ships ?? []].map(({ edge }) => edge)),
    fogVertices,
    hand: state.hands[playerId].resources,
    bank: resourceBank(state),
    scarcity, need, income, goldIncome,
    cardsPerRound: Math.max(0.8, totalIncome * Math.max(1, state.seatCount) / 36),
    points: score(state, playerId, true),
    leaderId, leaderPoints: Math.max(0, leaderPoints), pointsOf, pointCardOdds,
    seafarers, settledIslands, memo: new Map(),
  };
}

// The best of several options, nudged by the profile's noise so equal bots do not all play alike.
export function bestBy<T>(ctx: Pick<BotContext, "profile" | "random">, items: readonly T[], value: (item: T) => number): T | undefined {
  let best: T | undefined;
  let highest = -Infinity;
  for (const item of items) {
    const base = value(item);
    if (!Number.isFinite(base)) continue;
    const points = base + (ctx.profile.noise ? (ctx.random() - 0.5) * 2 * ctx.profile.noise * Math.max(1, Math.abs(base)) : 0);
    if (points > highest) {
      best = item;
      highest = points;
    }
  }
  return best;
}

export function missingCards(hand: CardCounts, cost: CardCounts) {
  return cardTypes.reduce((total, type) => total + Math.max(0, (cost[type] ?? 0) - (hand[type] ?? 0)), 0);
}

export function addCards(...piles: CardCounts[]) {
  const total: CardCounts = {};
  for (const pile of piles) for (const type of cardTypes) if (pile[type]) total[type] = (total[type] ?? 0) + pile[type]!;
  return total;
}

export function removeCards(hand: CardCounts, cost: CardCounts) {
  const rest: CardCounts = { ...hand };
  for (const type of cardTypes) if (cost[type]) rest[type] = (rest[type] ?? 0) - cost[type]!;
  return rest;
}

export function cardTotal(cards: CardCounts) {
  return cardTypes.reduce((total, type) => total + (cards[type] ?? 0), 0);
}
