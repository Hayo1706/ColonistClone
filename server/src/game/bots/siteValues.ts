import { resourceTypes, samePosition, type Resource } from "../../../../shared/board";
import { boatVertices } from "../../../../shared/boardGraph";
import { islandAt } from "../../../../shared/seafarers";
import { diceCombinations } from "../../../../shared/board";
import { tileResource, type BotContext } from "./botContext";

type Production = { value: number; types: Set<Resource | "gold">; byType: Partial<Record<Resource, number>>; numbers: number[] };

// What a building at the vertex would collect, in weighted pips. Setup asks for the numbers a cheat
// would show once the bot settles there.
export function siteProduction(ctx: BotContext, vertex: string, multiplier = 1, setupNumbers = false): Production {
  const production: Production = { value: 0, types: new Set(), byType: {}, numbers: [] };
  for (const tile of ctx.tilesByVertex.get(vertex) ?? []) {
    if (tile.fogged) {
      // Fog hides a tile the bot may still discover.
      production.value += ctx.weights.fogTile;
      continue;
    }
    const number = setupNumbers
      ? ctx.policy.hooks.settledNumber(ctx.state, ctx.playerId, vertex, tile) : tile.productionNumber;
    if (!number) continue;
    let pips = diceCombinations(number) * multiplier;
    // The robber moves on eventually, but it hurts while it sits there.
    if (samePosition(tile, ctx.state.robber)) pips *= ctx.weights.robberTile;
    production.numbers.push(number);
    if (tile.terrain === "gold") {
      production.value += pips * ctx.weights.gold;
      production.types.add("gold");
      continue;
    }
    const resource = tileResource(tile);
    if (!resource) continue;
    production.value += pips * ctx.scarcity[resource] * ctx.need[resource];
    production.types.add(resource);
    production.byType[resource] = (production.byType[resource] ?? 0) + pips;
  }
  return production;
}

function bestRate(ctx: BotContext, resource: Resource) {
  const { rates } = ctx.rules.bankTerms(ctx.policy.ports);
  return Math.min(...rates[resource].map(({ give, receive }) => give / receive));
}

// How much a harbor at the vertex would improve the bot's bank trades.
export function harborValue(ctx: BotContext, vertex: string, kind: "settlement" | "city", extra: Partial<Record<Resource, number>> = {}) {
  let value = 0;
  const ports = ctx.rules.ports(ctx.policy.ports);
  for (const boat of ctx.state.board.boats ?? []) {
    if (!boatVertices(boat).some(({ id }) => id === vertex)) continue;
    const { give, receive } = ports.tradeRate(boat, kind);
    const rate = give / receive;
    const types = boat.resource === "any" ? resourceTypes : [boat.resource];
    let gain = 0;
    for (const type of types) {
      const improvement = bestRate(ctx, type) - rate;
      if (improvement <= 0) continue;
      const flow = ctx.income[type] + (extra[type] ?? 0);
      gain += improvement * (boat.resource === "any" ? ctx.weights.anyHarbor + flow * ctx.weights.anyHarborFlow
        : ctx.weights.resourceHarbor + flow * ctx.weights.resourceHarborFlow);
    }
    value = Math.max(value, gain);
  }
  return value;
}

// Seafarers island bonus points the bot would earn by building its first settlement there.
export function islandBonus(ctx: BotContext, vertex: string) {
  if (!ctx.seafarers || ctx.state.setup) return 0;
  const island = islandAt(ctx.state.board, vertex);
  if (island === undefined || ctx.settledIslands.has(island)) return 0;
  return ctx.state.board.islands?.find(({ id }) => id === island)?.bonusPoints ?? 0;
}

// The worth of a new settlement at the vertex, not counting its victory point.
export function settlementValue(ctx: BotContext, vertex: string) {
  const key = `settlement:${vertex}`;
  const cached = ctx.memo.get(key);
  if (cached !== undefined) return cached;
  const production = siteProduction(ctx, vertex);
  let value = production.value;
  for (const type of production.types) {
    if (type === "gold") value += ctx.weights.goldVariety;
    else if (!ctx.income[type]) value += ctx.weights.newResource;
  }
  value += harborValue(ctx, vertex, "settlement", production.byType);
  value += islandBonus(ctx, vertex) * ctx.weights.point * ctx.weights.islandPoint;
  value += ctx.rules.ports(ctx.policy.ports).settlementReward(vertex) * ctx.weights.portReward;
  ctx.memo.set(key, value);
  return value;
}

// The extra production from upgrading the bot's own building at the vertex.
export function upgradeValue(ctx: BotContext, vertex: string) {
  return siteProduction(ctx, vertex).value + harborValue(ctx, vertex, "city") * ctx.weights.upgradeHarbor;
}
