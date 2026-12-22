import { resourceTypes } from "../../../../shared/board";
import type { BuildChoices } from "../building";
import { bestBy, tilePips, type BotContext } from "./botContext";
import { harborValue, settlementValue, siteProduction } from "./siteValues";
import { openSite, planRoutes } from "./routes";
import type { BotAction } from "./plans";

// The good sites two roads away, which the bot can expand to after setup.
function roomToGrow(ctx: BotContext, vertex: string) {
  let best = 0;
  const near = new Set((ctx.landLinks.get(vertex) ?? []).map(({ vertex: next }) => next));
  for (const next of near) {
    for (const { vertex: far } of ctx.landLinks.get(next) ?? []) {
      if (far === vertex || near.has(far) || !openSite(ctx, far)) continue;
      best = Math.max(best, settlementValue(ctx, far));
    }
  }
  return best;
}

// Open sites from best to worst by plain production, the order other players tend to take them in.
function rankedSites(ctx: BotContext) {
  return ctx.rankedSites ??= [...ctx.graph.vertices.keys()].filter((vertex) => openSite(ctx, vertex))
    .map((vertex) => ({ vertex, value: siteProduction(ctx, vertex, 1, true).value }))
    .sort((a, b) => b.value - a.value).map(({ vertex }) => vertex);
}

// Before the first placement, the second comes back only after the other players have each placed: those
// in later seats place twice. Assuming they take the best sites, guess what will be left and how well it
// would go with this site.
function secondSiteOutlook(ctx: BotContext, vertex: string, types: Set<string>) {
  const seat = ctx.state.players.findIndex(({ id }) => id === ctx.playerId);
  const between = 2 * (ctx.state.seatCount - 1 - seat);
  const near = new Set([vertex, ...(ctx.landLinks.get(vertex) ?? []).map(({ vertex: next }) => next)]);
  const left = rankedSites(ctx).filter((site) => !near.has(site)).slice(between, between + 4);
  let best = 0;
  for (const site of left) {
    const production = siteProduction(ctx, site, 1, true);
    let value = production.value;
    for (const type of production.types) if (!types.has(type)) value += ctx.weights.setupNewResource;
    best = Math.max(best, value);
  }
  return best;
}

export function setupSiteValue(ctx: BotContext, vertex: string, kind: "settlement" | "city") {
  const second = !!ctx.state.setup && ctx.state.setup.index >= ctx.state.seatCount;
  const production = siteProduction(ctx, vertex, kind === "city" ? 2 : 1, true);
  let value = production.value;
  const ownNumbers = new Set<number>();
  for (const { ownerId, vertex: built } of ctx.state.buildings) {
    if (ownerId !== ctx.playerId) continue;
    for (const tile of ctx.tilesByVertex.get(built) ?? []) if (tilePips(tile) && tile.productionNumber) ownNumbers.add(tile.productionNumber);
  }
  for (const type of production.types) {
    if (type === "gold") value += 1;
    else if (!ctx.income[type]) value += ctx.weights.setupNewResource;
  }
  // Numbers the bot already has pay on the same rolls, so new numbers smooth its income.
  for (const number of production.numbers) if (ownNumbers.has(number)) value -= ctx.weights.setupRepeatNumber;
  value += harborValue(ctx, vertex, kind, production.byType) * (second ? 1 : ctx.weights.setupFirstHarbor);
  // The second settlement pays its tiles at once, and wood and brick start the first road out.
  if (second) {
    for (const tile of ctx.tilesByVertex.get(vertex) ?? []) {
      if (tile.fogged) continue;
      if (tile.terrain === "lumber" || tile.terrain === "brick") value += ctx.weights.setupWoodBrick;
      else if (resourceTypes.some((type) => type === tile.terrain)) value += ctx.weights.setupOtherCard;
    }
  }
  if (ctx.seafarers && ctx.shipLinks.has(vertex)) value += ctx.weights.setupCoast;
  if (!second && ctx.weights.setupForesight) value += ctx.weights.setupForesight * secondSiteOutlook(ctx, vertex, production.types);
  return value + roomToGrow(ctx, vertex) * ctx.weights.setupRoom;
}

// Setup: the best site for the starting building, then the road or ship toward the best expansion.
export function setupAction(ctx: BotContext, build: BuildChoices): BotAction | undefined {
  const { options } = build;
  if (ctx.state.setup?.vertex === null) {
    const kind = options.city.length ? "city" : "settlement";
    const site = bestBy(ctx, options[kind], (vertex) => setupSiteValue(ctx, vertex, kind));
    return site ? { type: "build", kind, target: site } : undefined;
  }
  const routes = [...planRoutes(ctx, "road", options.road), ...ctx.seafarers ? planRoutes(ctx, "ship", options.ship) : []];
  const route = bestBy(ctx, routes, ({ value, piece }) => value + (piece === "road" ? 0.5 : 0));
  if (route) return { type: "build", kind: route.piece, target: route.edge };
  const fallback = options.road[0] ?? options.ship[0];
  return fallback ? { type: "build", kind: options.road.length ? "road" : "ship", target: fallback } : undefined;
}
