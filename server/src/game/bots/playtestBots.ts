import { resourceTypes } from "../../../../shared/board";
import { cardTypes, type Card } from "../../../../shared/cards";
import { isMatchBot, resourceCount, tradeResponseMs, type CardCounts } from "../../../../shared/match";
import { canAcceptTrade, isTradeRecipient } from "../../../../shared/trading";
import { buildOptions, placementOptions, type BuildChoices } from "../building";
import { developmentAvailabilityFor, developmentStepFor } from "../development";
import type { MatchPolicy } from "../matchPolicy";
import { botDraw } from "../random";
import { resourceBank, resourcesIn } from "../resources/resourceBank";
import { resourceChoiceFor } from "../resources/resourceChoice";
import { robberStepFor } from "../robber";
import { shipMoveOptions } from "../seafarers/ships";
import { tradingOpen } from "../trading";
import { canRoll, turnClockOpen, type MatchState } from "../turn/turns";
import { bestBy, cardTotal, createBotContext, missingCards, removeCards, type BotContext } from "./botContext";
import { botProfileFor } from "./botProfiles";
import { chooseDiscards, chooseTakenCards, takeAllChoice, wantsFor } from "./cards";
import { chooseDevelopmentCard, developmentPlay } from "./developmentCards";
import { bestPlan, listPlans, type BotAction, type Plan } from "./plans";
import { chooseRobberTarget, chooseVictim } from "./robber";
import { planRoutes } from "./routes";
import { setupAction } from "./setup";
import { shipMove } from "./ships";
import { acceptsOffer, bankTradeDown, bankTradeToward, settleOwnOffers, tradeOffer } from "./trades";
import { randomBotAction } from "./randomPlay";

// waitUntil holds the move back, such as an offer left open for slower players.
export type BotChoice = { playerId: string; action: BotAction; waitUntil?: number };

// How long a bot pauses before the move, so its play reads naturally in a published match.
export function botActionDelay(state: MatchState, choice: Pick<BotChoice, "playerId" | "action">) {
  const { pace } = botProfileFor(state, choice.playerId);
  const active = state.players[state.activeSeat]?.id === choice.playerId;
  const [minimum, maximum] = choice.action.type === "roll" ? pace.roll : active ? pace.action : pace.reply;
  return minimum + Math.floor(botDraw(state) * (maximum - minimum + 1));
}

// The next move for any bot seat. controls says which seats the bots play. Bot random picks come from
// the match seed's bot stream, so planning a move never shifts the dice or decks.
export function playtestBotAction(policy: MatchPolicy, state: MatchState, now: number,
  controls: (playerId: string) => boolean = isMatchBot): BotChoice | undefined {
  if (state.awaitingNewGame || state.winnerId || policy.hooks.holdsPlay(state)) return;
  const random = () => botDraw(state);
  const contextFor = (playerId: string) => createBotContext(policy, state, playerId, random);
  // Goals for a bot outside its own build step, used to pick cards and judge offers.
  const plansFor = (ctx: BotContext) => state.setup ? [] : listPlans(ctx, placementOptions(policy, state, ctx.rules, false, true));

  if (state.developmentPurchase) {
    const { playerId, options } = state.developmentPurchase;
    if (!controls(playerId)) return;
    const ctx = contextFor(playerId);
    const card = ctx.profile.random ? options[Math.floor(random() * options.length)] : chooseDevelopmentCard(ctx, options, plansFor(ctx));
    return { playerId, action: { type: "chooseDevelopmentPurchase", card } };
  }

  const question = state.modeChoices?.[0];
  if (question) {
    const playerId = question.waiting.find(controls);
    const handler = policy.hooks.choices[question.kind];
    // A person still has to answer. Play stays paused until they do or run out of time.
    if (!playerId || !handler || now >= (question.deadline ?? Infinity)) return;
    return { playerId, action: { type: "answerChoice", id: question.id, answer: handler.automatic(state, playerId, question, random) } };
  }

  const bank = resourceBank(state);
  const activeId = state.players[state.activeSeat]?.id;
  for (const { id } of state.players) {
    if (!controls(id)) continue;
    const discard = robberStepFor(state, id);
    const choice = resourceChoiceFor(state, id, bank);
    const offer = state.tradeOffers.find((offer) => isTradeRecipient(offer, id) && !offer.responses[id] &&
      now < offer.expiresAt);
    const discarding = discard?.type === "discard" && discard.required > 0 && now < discard.deadline;
    if (!discarding && !(choice?.required && now < choice.deadline) && !offer) continue;
    const ctx = contextFor(id);
    const wants = ctx.profile.random ? wantsFor([]) : wantsFor(plansFor(ctx));
    if (discarding) {
      const cards = ctx.profile.random ? randomCards(ctx, ctx.hand, discard.required) : chooseDiscards(ctx, wants, discard.required);
      return { playerId: id, action: { type: "discard", rollId: discard.rollId, cards } };
    }
    if (choice?.required && now < choice.deadline) {
      const cards = ctx.profile.random ? randomCards(ctx, resourcesIn(bank), choice.required) : chooseTakenCards(ctx, wants, choice.required, resourcesIn(bank));
      return { playerId: id, action: { type: "chooseResources", id: choice.id, cards } };
    }
    if (offer) {
      if (!acceptsOffer(ctx, wants, offer)) return { playerId: id, action: { type: "replyTrade", offerId: offer.id, reply: "decline" } };
      // An offer can only be taken while its maker's turn is open. Until then the bot holds its answer.
      if (tradingOpen(state, now) && offer.fromPlayerId === activeId && canAcceptTrade(offer, id, ctx.hand)) {
        return { playerId: id, action: { type: "replyTrade", offerId: offer.id, reply: "accept" } };
      }
    }
  }

  const playerId = activeId;
  if (!playerId || !controls(playerId)) return;
  if (canRoll(state, playerId, now, true)) return { playerId, action: { type: "roll" } };
  const ctx = contextFor(playerId);
  const development = developmentStepFor(state, playerId, bank);
  if (development?.type === "choose") {
    const wants = ctx.profile.random ? wantsFor([]) : wantsFor(plansFor(ctx));
    const cards = development.card === "harvest"
      ? (ctx.profile.random ? randomCards(ctx, resourcesIn(bank), development.required) : chooseTakenCards(ctx, wants, development.required, resourcesIn(bank)))
      : { [(ctx.profile.random ? resourceTypes[Math.floor(random() * resourceTypes.length)] : takeAllChoice(ctx, wants)?.type) ?? resourceTypes[0]]: 1 };
    return { playerId, action: { type: "chooseDevelopment", cards } };
  }
  if (state.rollDeadline !== undefined || state.resourceChoicePhase || !turnClockOpen(state, now)) return;
  const robber = robberStepFor(state, playerId);
  if (robber?.type === "move") {
    const target = ctx.profile.random ? robber.targets[Math.floor(random() * robber.targets.length)] : chooseRobberTarget(ctx, robber);
    return target && { playerId, action: { type: "moveRobber", target } };
  }
  if (robber?.type === "victim") {
    const victim = ctx.profile.random ? robber.playerIds[Math.floor(random() * robber.playerIds.length)] : chooseVictim(ctx, robber);
    return victim ? { playerId, action: { type: "chooseRobberVictim", playerId: victim } } : undefined;
  }
  if (state.robberPhase || state.developmentChoice) return;

  const build = buildOptions(policy, state, ctx.rules, true);
  if (ctx.profile.random) {
    const action = randomBotAction(policy, state, ctx, build);
    return action && { playerId, action };
  }
  if (state.setup) {
    const action = setupAction(ctx, build);
    return action && { playerId, action };
  }
  const own = settleOwnOffers(ctx, now, tradeResponseMs);
  if (own) return { playerId, ...own };
  return { playerId, action: turnAction(ctx, build, now) };
}

function randomCards(ctx: BotContext, available: CardCounts, count: number) {
  const remaining = { ...available };
  const cards: CardCounts = {};
  for (let i = 0; i < count; i += 1) {
    const options = cardTypes.filter((type) => (remaining[type] ?? 0) > 0);
    const type: Card | undefined = options[Math.floor(ctx.random() * options.length)];
    if (!type) break;
    remaining[type] = (remaining[type] ?? 0) - 1;
    cards[type] = (cards[type] ?? 0) + 1;
  }
  return cards;
}

function payableNow(build: BuildChoices, { action }: Plan) {
  if (action.type === "buyDevelopment") return build.canBuyDevelopment;
  return action.type === "build" && build.options[action.kind].includes(action.target);
}

// The bot's move during its own turn, after the roll and any robber or card step.
function turnAction(ctx: BotContext, build: BuildChoices, now: number): BotAction {
  const { policy, state, rules, playerId } = ctx;
  // Road Building places its free pieces where they lead furthest.
  if (state.roadBuildingRemaining) {
    const routes = [...planRoutes(ctx, "road", build.options.road), ...planRoutes(ctx, "ship", build.options.ship)];
    const route = bestBy(ctx, routes, ({ value }) => value);
    if (route) return { type: "build", kind: route.piece, target: route.edge };
    return { type: "end" };
  }

  const plans = listPlans(ctx, placementOptions(policy, state, rules, false, true));
  const best = bestPlan(ctx, plans);
  const wants = wantsFor(plans);
  const payable = plans.filter((plan) => payableNow(build, plan));
  // A winning move or a free placement comes first.
  const urgent = bestBy(ctx, payable.filter(({ value, cost }) => value >= 1000 || !cardTotal(cost)), ({ value }) => value);
  if (urgent) return urgent.action;

  const card = developmentPlay(ctx, developmentAvailabilityFor(policy, state, playerId, now, true, ctx.bank), plans, wants);
  if (card) return card;

  // Build the best goal, or one nearly as good that the bot can already pay for.
  const ready = bestBy(ctx, payable.filter(({ priority }) => best && priority >= best.priority * ctx.weights.readyShare), ({ priority }) => priority);
  if (ready) return ready.action;

  const trading = tradingOpen(state, now);
  if (best && trading) {
    const overLimit = resourceCount(ctx.hand) > rules.discardLimit;
    // Trade when it completes the move, or when the cards given are idle anyway.
    const trade = bankTradeToward(ctx, best.cost, !overLimit) ?? bankTradeToward(ctx, best.cost, false, best.total);
    if (trade) return trade;
    const offer = tradeOffer(ctx, wants);
    if (offer) return offer;
  }

  // Spend on smaller goals with cards the best goal does not need.
  const keep = best?.cost ?? {};
  const spare = bestBy(ctx, payable.filter((plan) => plan !== best && plan.value >= ctx.weights.spareValue &&
    missingCards(removeCards(ctx.hand, plan.cost), keep) <= missingCards(ctx.hand, keep)), ({ priority }) => priority);
  if (spare) return spare.action;

  const sail = ctx.seafarers ? shipMove(ctx, shipMoveOptions(policy, state, rules, true)) : undefined;
  if (sail) return sail;

  // A hand over the discard limit is at risk on a 7, so spend it or trade it down.
  if (resourceCount(ctx.hand) > rules.discardLimit) {
    const spend = bestBy(ctx, payable.filter(({ value }) => value > 0), ({ value }) => value);
    if (spend) return spend.action;
    if (trading) {
      const trade = bankTradeDown(ctx, wants);
      if (trade) return trade;
    }
  }
  return { type: "end" };
}
