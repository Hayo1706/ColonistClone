import type { GameplayAction } from "../turn/parseGameplayAction";
import { resourceTypes, type Resource } from "../../../../shared/board";
import { developmentDeckCounts, type ResourceCounts } from "../../../../shared/match";
import type { BuildChoices } from "../building";
import { addCards, bestBy, cardTotal, missingCards, tilePips, type BotContext } from "./botContext";
import { settlementValue, upgradeValue } from "./siteValues";
import { longestRoadRoute, openSite, planRoutes, type Route } from "./routes";

export type BotAction = GameplayAction;

// A goal the bot works toward: the move to make once it can pay, and what the whole goal still costs,
// including later pieces such as the settlement at the end of a road.
export type Plan = {
  action: BotAction;
  cost: ResourceCounts;
  total: ResourceCounts;
  value: number;
  priority: number;
  // Victory points the goal is expected to bring once reached.
  points: number;
  // The settlement site the goal takes, directly or at the end of its route.
  site?: string;
};

// Points are worth more as the bot nears the goal, and a winning point is worth everything.
export function victoryValue(ctx: BotContext, gained: number) {
  if (ctx.points + gained >= ctx.state.settings.winningPoints) return 1000;
  return gained * ctx.weights.point * (1 + Math.max(0, ctx.points - 4) * ctx.weights.lateGamePoint);
}

// The best bank rate for a resource. Rates do not change during one decision, so they are worked out once.
export function bankRate(ctx: BotContext, resource: Resource) {
  ctx.bankRates ??= bankRates(ctx);
  return ctx.bankRates[resource];
}

function bankRates(ctx: BotContext): Record<Resource, number> {
  const { rates } = ctx.rules.bankTerms(ctx.policy.ports);
  return Object.fromEntries(resourceTypes.map((type) =>
    [type, Math.min(...rates[type].map(({ give, receive }) => give / receive))])) as Record<Resource, number>;
}

// Cards the bot could buy from the bank with what it holds beyond the goal's needs.
function tradeableCards(ctx: BotContext, hand: ResourceCounts, keep: ResourceCounts) {
  return resourceTypes.reduce((total, type) =>
    total + Math.floor(Math.max(0, (hand[type] ?? 0) - (keep[type] ?? 0)) / bankRate(ctx, type)), 0);
}

// Cards still to collect from dice, after bank trades with the surplus.
export function cardsToCollect(ctx: BotContext, cost: ResourceCounts, hand = ctx.hand) {
  return Math.max(0, missingCards(hand, cost) - tradeableCards(ctx, hand, cost));
}

// Rounds of dice until the bot could pay for cost. Cards it does not produce come slowly, unless the bank
// can turn its other income into them.
function roundsToCollect(ctx: BotContext, cost: ResourceCounts) {
  const general = cardsToCollect(ctx, cost) / ctx.cardsPerRound;
  const share = ctx.weights.incomeAware;
  if (!share) return general;
  const seats = Math.max(1, ctx.state.seatCount);
  let slowest = 0;
  for (const type of resourceTypes) {
    const short = (cost[type] ?? 0) - (ctx.hand[type] ?? 0);
    if (short <= 0) continue;
    const produced = (ctx.income[type] + ctx.goldIncome / resourceTypes.length) * seats / 36;
    const traded = ctx.cardsPerRound / bankRate(ctx, type) / 2;
    slowest = Math.max(slowest, short / Math.max(0.15, produced + traded));
  }
  return (1 - share) * general + share * Math.max(general, slowest);
}

// Whether one more Guard card could take Largest Army.
function armyInReach(ctx: BotContext) {
  const { state, playerId } = ctx;
  const played = state.robberCardsPlayed[playerId] ?? 0;
  const knights = played + (state.hands[playerId].development.guard ?? 0);
  const rival = Math.max(0, ...state.players.filter(({ id }) => id !== playerId).map(({ id }) => state.robberCardsPlayed[id] ?? 0));
  return !!ctx.rules.largestArmyPoints && state.awardHolders.largestArmy !== playerId && knights + 1 >= Math.max(3, rival + 1);
}

// A card is a Victory Point card at the odds of the unseen cards, and a Guard at Guard odds may take Largest Army.
function developmentPoints(ctx: BotContext) {
  const guardOdds = developmentDeckCounts.guard / Object.values(developmentDeckCounts).reduce((total, count) => total + count, 0);
  return ctx.pointCardOdds + (armyInReach(ctx) ? guardOdds * ctx.rules.largestArmyPoints : 0);
}

function developmentValue(ctx: BotContext) {
  let value = ctx.weights.developmentCard;
  if (armyInReach(ctx)) value += ctx.rules.largestArmyPoints * ctx.weights.armyRace;
  if (ctx.rules.chooseDevelopmentPurchase) value += ctx.weights.developmentScout;
  // Free Point cards weigh more as the bot nears the winning score.
  value += Math.max(0, ctx.points - 5) * ctx.weights.lateDevelopment;
  return value;
}

function routePlans(ctx: BotContext, routes: Route[], settlementCost: ResourceCounts): Plan[] {
  const pieceCost = (route: Route) => ctx.rules.purchase(route.piece, route.edge).cost;
  return [...routes].sort((a, b) => b.value - a.value).slice(0, 3).filter(({ value }) => value > 0).map((route) => {
    const cost = pieceCost(route);
    const pieces = Array.from({ length: route.distance }, () => ctx.rules.purchase(route.piece).cost);
    return {
      action: { type: "build", kind: route.piece, target: route.edge } as const,
      cost,
      total: addCards(...pieces, route.target ? settlementCost : {}),
      value: route.value,
      priority: 0,
      points: route.target ? 1 : 0,
      site: route.target,
    };
  });
}

// Every goal the bot could pursue this turn, with a priority that weighs value against the cards still
// missing. choices must list every legal target regardless of cost.
export function listPlans(ctx: BotContext, choices: BuildChoices): Plan[] {
  const { rules, state } = ctx;
  const { options } = choices;
  const plans: Plan[] = [];
  const priceOf = (kind: "settlement" | "city" | "castle", target: string) =>
    rules.freePlacement(kind, target, ctx.buildingAt.get(target)) ? undefined : rules.purchase(kind, target).cost;
  const add = (action: BotAction, cost: ResourceCounts | undefined, value: number, points: number) =>
    plans.push({ action, cost: cost ?? {}, total: cost ?? {}, value: cost ? value : value + 25, priority: 0, points });

  for (const vertex of options.settlement) {
    add({ type: "build", kind: "settlement", target: vertex }, priceOf("settlement", vertex),
      victoryValue(ctx, 1) + settlementValue(ctx, vertex), 1);
    plans[plans.length - 1].site = vertex;
  }
  for (const vertex of options.city) {
    const existing = ctx.buildingAt.get(vertex);
    // Surprise City may also place a city on an empty site.
    const value = existing ? victoryValue(ctx, 1) + upgradeValue(ctx, vertex)
      : victoryValue(ctx, 2) + settlementValue(ctx, vertex) + upgradeValue(ctx, vertex);
    add({ type: "build", kind: "city", target: vertex }, priceOf("city", vertex), value, existing ? 1 : 2);
  }
  for (const vertex of options.castle) {
    add({ type: "build", kind: "castle", target: vertex }, priceOf("castle", vertex), victoryValue(ctx, 1) + upgradeValue(ctx, vertex) + 1, 1);
  }
  if (state.deck.length) add({ type: "buyDevelopment" }, rules.purchase("development").cost, developmentValue(ctx), developmentPoints(ctx));

  const settlementCost = rules.purchase("settlement").cost;
  plans.push(...routePlans(ctx, planRoutes(ctx, "road", options.road), settlementCost));
  if (ctx.seafarers) plans.push(...routePlans(ctx, planRoutes(ctx, "ship", options.ship), settlementCost));
  const longest = longestRoadRoute(ctx, options.road);
  if (longest) {
    const cost = rules.purchase("road", longest.edge).cost;
    plans.push({ action: { type: "build", kind: "road", target: longest.edge }, cost,
      total: addCards(...Array.from({ length: longest.distance }, () => rules.purchase("road").cost)), value: longest.value, priority: 0,
      points: rules.longestRoadPoints });
  }

  leanTowardStrategy(ctx, plans, options.settlement.length);
  blockLeader(ctx, plans);

  const toWin = state.settings.winningPoints - ctx.points;
  const endgame = ctx.weights.endgameFocus && toWin <= ctx.weights.endgameReach ? ctx.weights.endgameFocus : 0;
  for (const plan of plans) {
    const rounds = roundsToCollect(ctx, plan.total);
    // A missing resource the bank has run out of makes a goal much harder to reach.
    const shortage = resourceTypes.some((type) => (plan.cost[type] ?? 0) > (ctx.hand[type] ?? 0) && !ctx.bank[type]) ? 0.5 : 1;
    const slowness = 1 + rounds + cardTotal(plan.total) * ctx.weights.cardCost;
    plan.priority = shortage * plan.value / slowness;
    // Near the end only the race to the last points counts: the fastest points win, production barely matters.
    if (endgame) plan.priority = (1 - endgame) * plan.priority + endgame * shortage * plan.points * ctx.weights.point * 2 / slowness;
  }
  return plans;
}

// Good players commit to a way of winning instead of spreading their cards over everything. A bot weighs the
// two ways to its points: upgrading and buying cards, fed by ore and grain, or spreading out with roads and
// settlements, fed by lumber and brick and only open while there is room. It leans toward the one its
// production and the board favour, from -1 (spread out) to 1 (upgrade), and tilts every goal's value that way.
export function strategyLean(ctx: BotContext, openSites: number) {
  const { income } = ctx;
  const upgrade = income.ore + income.grain;
  const spread = income.lumber + income.brick;
  let lean = (upgrade - spread) / Math.max(1, upgrade + spread);
  // Spreading out needs somewhere to go: sites to settle now, or roads that reach one.
  if (!openSites) lean += ctx.weights.noRoomLean;
  return Math.max(-1, Math.min(1, lean));
}

const isUpgrade = (action: BotAction) => action.type === "buyDevelopment" || (action.type === "build" && (action.kind === "city" || action.kind === "castle"));

function leanTowardStrategy(ctx: BotContext, plans: Plan[], settleNow: number) {
  const strength = ctx.weights.strategyLean;
  if (!strength) return;
  const reachable = plans.filter(({ action }) => action.type === "build" && (action.kind === "road" || action.kind === "ship") && action.target).length;
  let lean = strategyLean(ctx, settleNow + reachable);
  // Commit further to whichever way already offers the better goal.
  if (ctx.weights.commitLean) {
    const best = (upgrading: boolean) => Math.max(0, ...plans.filter(({ action }) => upgrading === isUpgrade(action)).map(({ value, total }) =>
      value / (1 + roundsToCollect(ctx, total))));
    const up = best(true);
    const out = best(false);
    lean = Math.max(-1, Math.min(1, lean + ctx.weights.commitLean * (up - out) / Math.max(1, up + out)));
  }
  for (const plan of plans) {
    const { action } = plan;
    const upgrading = isUpgrade(action);
    const spreading = action.type === "build" && (action.kind === "settlement" || action.kind === "road" || action.kind === "ship");
    // Winning and free moves keep their full value.
    if (plan.value >= 1000 || !cardTotal(plan.cost)) continue;
    if (upgrading) plan.value *= 1 + strength * lean;
    else if (spreading) plan.value *= 1 - strength * lean;
  }
}

// Sites the leader can settle within two roads of their network, with what each would produce for them.
function leaderSites(ctx: BotContext) {
  if (ctx.leaderSites) return ctx.leaderSites;
  const sites = new Map<string, number>();
  const leader = ctx.leaderId;
  if (leader) {
    const reach = new Set<string>();
    for (const { ownerId, vertex } of ctx.state.buildings) if (ownerId === leader) reach.add(vertex);
    for (const { ownerId, edge } of ctx.state.roads) {
      if (ownerId !== leader) continue;
      const side = ctx.graph.edges.get(edge);
      if (side) reach.add(side.from.id).add(side.to.id);
    }
    let frontier = [...reach];
    for (let step = 0; step < 2; step += 1) {
      const next: string[] = [];
      for (const vertex of frontier) {
        // Another player's building blocks the way through.
        const building = ctx.buildingAt.get(vertex);
        if (building && building.ownerId !== leader) continue;
        for (const { vertex: neighbor, edge } of ctx.landLinks.get(vertex) ?? []) {
          if (reach.has(neighbor) || ctx.occupiedEdges.has(edge)) continue;
          reach.add(neighbor);
          next.push(neighbor);
        }
      }
      frontier = next;
    }
    for (const vertex of reach) {
      if (!openSite(ctx, vertex)) continue;
      let pips = 0;
      for (const tile of ctx.tilesByVertex.get(vertex) ?? []) pips += tilePips(tile);
      sites.set(vertex, pips);
    }
  }
  return ctx.leaderSites = sites;
}

// Taking a site the leader is heading for slows them down, more so the closer they are to winning.
function blockLeader(ctx: BotContext, plans: Plan[]) {
  const weight = ctx.weights.blockLeader;
  if (!weight || !ctx.leaderId || ctx.leaderPoints < ctx.points) return;
  const sites = leaderSites(ctx);
  const threat = ctx.leaderPoints / Math.max(1, ctx.state.settings.winningPoints);
  for (const plan of plans) {
    const pips = plan.site ? sites.get(plan.site) : undefined;
    if (pips) plan.value += weight * pips * threat;
  }
}

export function bestPlan(ctx: BotContext, plans: Plan[]) {
  return bestBy(ctx, plans, ({ priority }) => priority);
}
