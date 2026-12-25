import { automaticDevelopmentCards, startDevelopmentChoiceTimer, type DevelopmentPurchase } from "../development";
import type { CheatState } from "../cheatMode";
import { advancePlayerEffects, type PlayerEffect } from "../playerEffects";
import type { MatchPolicy } from "../matchPolicy";
import { canRollBeforeDeadline, rollWindowMs } from "../../../../shared/roll";
import { declineUncoveredTrades, hasTradeResponders } from "../trading";
import { activity, mention, recordActivity, recordCardEffects, recordRoundStart } from "./activityLog";
import {
  defaultMatchSettings, developmentDeckCounts, matchConfig, minSetupTurnSeconds, type ActivityLogEntry, type Building, type DevelopmentCard, type DiceRoll, type MatchAction, type MatchPlayer,
  type MatchStatistics, type GameSetupDraft, type MatchSettings, type PlayableDevelopmentCard, type PrivateHand, type ResourceDevelopmentCard, type Road, type TradeOffer,
} from "../../../../shared/match";
import { startingRobberTile, type Board, type BoardPosition } from "../../../../shared/board";
import { recordRollStatistics, recordTurnTime } from "../statistics";
import { expireRobberDiscards, type RobberPhase } from "../robber";
import type { AwardHolders } from "../scoring/awards";
import { mergeCardEffects, type CardEffects } from "../cardEffects";
import { expireResourceChoice, type ResourceChoicePhase } from "../resources/resourceChoice";
import { applyMatchAction } from "./applyMatchAction";
import { expireModeChoice, type ModeChoice } from "./modeChoices";
import { waitingForAnswer } from "./pendingSteps";
import { runRollSteps } from "./rollSteps";
import { rulesForPlayer } from "../playerRules";
import { buildOptions } from "../building";
import { checkVictory } from "../scoring/scoring";
import { createMatchRandom, draw, type MatchRandom } from "../random";
import { seafarersEnabled } from "../seafarers/seafarersMatch";

export type MatchState = {
  board: Board;
  seatCount: number;
  expiresAt?: number;
  random: MatchRandom;
  awaitingNewGame?: true;
  gameSetupDraft?: GameSetupDraft;
  gameStartRevision?: number;
  godMode?: true;
  playtestBots?: true;
  instantBots?: true;
  spectatorIds?: string[];
  // Kept between games. spectatorIds here lists who chose to sit out the next one.
  lobby?: { hostId?: string; readyIds: string[]; spectatorIds: string[] };
  players: MatchPlayer[];
  activeSeat: number;
  turn: number;
  turnStartRevision: number;
  deadline: number | null;
  rollDeadline?: number;
  pendingBotAction?: { playerId: string; type: MatchAction["type"]; at: number };
  remainingMs: number;
  roll: DiceRoll | null;
  statistics: MatchStatistics;
  activeSeatSince?: number;
  rollCounts?: Record<number, number>;
  cheats?: CheatState;
  playerEffects?: PlayerEffect[];
  dryStreaks?: Record<string, number>;
  dryRollRecipients?: string[];
  robber: BoardPosition | null;
  robberPhase: RobberPhase | null;
  robberCardsPlayed: Record<string, number>;
  awardHolders: AwardHolders;
  activityLog?: ActivityLogEntry[];
  // Counts each robber's thefts by victim. Kept apart from the log, which drops old entries.
  robberies?: Record<string, Record<string, number>>;
  developmentChoice: ResourceDevelopmentCard | null;
  developmentChoiceDeadline?: number;
  developmentPurchase?: DevelopmentPurchase;
  resourceChoicePhase?: ResourceChoicePhase;
  // Questions from optional modes. The first one is open and the others follow it.
  modeChoices?: ModeChoice[];
  lastModeChoiceId?: number;
  // Ids of the steps still to run for the current roll.
  rollSteps?: string[];
  roadBuildingRemaining?: number;
  diceBag?: [number, number][];
  developmentThisTurn: { activated: boolean; bought: Partial<Record<PlayableDevelopmentCard, number>>; purchaseIds: string[] };
  tradeOffers: TradeOffer[];
  lastTradeOfferRevision: Record<string, number>;
  revision: number;
  setup: { index: number; vertex: string | null } | null;
  buildings: Building[];
  roads: Road[];
  // Seafarers only. shipTurn holds the ships built and the moves made this turn. homeIslands lists the
  // island ids of each player's setup settlements.
  ships?: Road[];
  pirate?: BoardPosition | null;
  shipTurn?: { built: string[]; moves: number };
  homeIslands?: Record<string, number[]>;
  hands: Record<string, PrivateHand>;
  deck: DevelopmentCard[];
  settings: MatchSettings;
  winnerId: string | null;
};

export function emptyHand(): PrivateHand {
  return { resources: {}, development: {} };
}

function setupTurnMs(settings: MatchSettings) {
  return Math.max(minSetupTurnSeconds, settings.turnSeconds) * 1000;
}

export function createMatch(
  board: Board, settings = defaultMatchSettings, seatCount = matchConfig.seatCount, random = createMatchRandom(),
): MatchState {
  return {
    board, seatCount, random, players: [], activeSeat: 0, turn: 1, turnStartRevision: 0, deadline: null,
    remainingMs: setupTurnMs(settings), roll: null,
    robber: startingRobberTile(board), robberPhase: null, robberCardsPlayed: {}, developmentChoice: null,
    awardHolders: { longestRoad: null, largestArmy: null },
    developmentThisTurn: { activated: false, bought: {}, purchaseIds: [] },
    tradeOffers: [], lastTradeOfferRevision: {},
    revision: 0, setup: { index: 0, vertex: null }, buildings: [], roads: [], hands: {},
    settings, winnerId: null, statistics: { players: {}, turnTimeMs: {} },
    ...(seafarersEnabled(settings) && { ships: [], pirate: board.pirate ?? null, homeIslands: {} }),
    deck: (Object.keys(developmentDeckCounts) as DevelopmentCard[])
      .flatMap((card) => Array<DevelopmentCard>(developmentDeckCounts[card]).fill(card)),
  };
}

export function setupPlacementCount(state: MatchState) {
  return 2 * state.seatCount;
}

// Setup runs forward through the seats, then back to the first seat.
export function setupSeat(state: MatchState, step: number) {
  return step < state.seatCount ? step : setupPlacementCount(state) - step - 1;
}

export function setupStep(policy: MatchPolicy, state: MatchState) {
  if (!state.setup || policy.hooks.holdsPlay(state)) return null;
  const piece = state.setup.vertex === null ? policy.hooks.setupPiece(state, state.players[state.activeSeat]?.id, "settlement") : "road";
  return { index: state.setup.index, total: setupPlacementCount(state), piece } as const;
}

export function recordSetupSettlement(state: MatchState, vertex: string) {
  if (!state.setup) return false;
  state.setup.vertex = vertex;
  return state.setup.index >= state.seatCount;
}

export function advanceSetup(policy: MatchPolicy, state: MatchState, now: number) {
  if (!state.setup) return;
  recordTurnTime(state, now);
  const next = state.setup.index + 1;
  state.deadline = null;

  if (next === setupPlacementCount(state)) {
    state.setup = null;
    state.activeSeat = 0;
    checkVictory(state, now);
    if (!state.winnerId) openRollWindow(state, now);
    return;
  }
  state.setup = { index: next, vertex: null };
  state.remainingMs = setupTurnMs(state.settings);
  state.activeSeat = setupSeat(state, next);
  startOrResumeTurn(policy, state, now);
}

function rollDice(state: MatchState): DiceRoll {
  let dice: [number, number];
  if (state.settings.balancedDice) {
    if (!state.diceBag?.length) {
      state.diceBag = Array.from({ length: 36 }, (_, i) => [1 + Math.floor(i / 6), 1 + i % 6]);
    }
    [dice] = state.diceBag.splice(Math.floor(draw(state) * state.diceBag.length), 1);
  } else {
    dice = [1 + Math.floor(draw(state) * 6), 1 + Math.floor(draw(state) * 6)];
  }
  return { dice, total: dice[0] + dice[1], turn: state.turn };
}

export function waitingForTrade(state: MatchState) {
  return state.tradeOffers.some((offer) => hasTradeResponders(state, offer)) && !waitingForAnswer(state) && !state.roadBuildingRemaining;
}

export function turnClockOpen(state: MatchState, now: number) {
  return state.deadline === null ? waitingForTrade(state) : now < state.deadline;
}

export function pauseTurn(state: MatchState, now: number) {
  if (state.deadline === null) return;
  state.remainingMs = Math.max(0, state.deadline - now);
  state.deadline = null;
}

export function addActionTime(state: MatchState) {
  const bonusMs = 5_000;
  if (state.deadline === null) state.remainingMs += bonusMs;
  else state.deadline += bonusMs;
}

function applyTurnRoll(policy: MatchPolicy, state: MatchState) {
  state.turnStartRevision = state.revision;
  const roll = rollDice(state);
  state.roll = roll;
  recordRoundStart(state);
  activity(state)`${mention(state.players[state.activeSeat]?.id)} rolled ${roll.total} (${roll.dice.join(" + ")}).`;
  state.rollCounts ??= {};
  state.rollCounts[roll.total] = (state.rollCounts[roll.total] ?? 0) + 1;
  recordRollStatistics(state, roll.total);
  state.rollSteps = policy.rollSteps.map(({ id }) => id);
}

export function startOrResumeTurn(policy: MatchPolicy, state: MatchState, now: number) {
  if (state.awaitingNewGame || policy.hooks.holdsPlay(state) || state.resourceChoicePhase || state.modeChoices?.length || state.developmentChoice || state.rollDeadline !== undefined) return;
  if (state.developmentPurchase) {
    state.deadline ??= now + state.remainingMs;
    return;
  }
  if (state.setup) {
    state.statistics.startedAt ??= now;
    state.activeSeatSince ??= now;
    state.deadline ??= now + state.remainingMs;
    return;
  }
  if (state.roll?.turn !== state.turn) applyTurnRoll(policy, state);
  runRollSteps(policy, state, now);
  if (state.winnerId || state.resourceChoicePhase || state.modeChoices?.length) return;
  if (state.robberPhase && state.robberPhase.discardDeadline !== null) return;
  // Every move that takes cards from another player ends up here.
  declineUncoveredTrades(state);
  if (waitingForTrade(state)) {
    pauseTurn(state, now);
    return;
  }
  state.deadline ??= now + state.remainingMs;
}

function openRollWindow(state: MatchState, now: number) {
  state.remainingMs = state.settings.turnSeconds * 1000;
  state.deadline = null;
  state.rollDeadline = now + rollWindowMs;
}

function finishTurn(state: MatchState, now: number, expired = false): CardEffects {
  if (expired) activity(state)`${mention(state.players[state.activeSeat]?.id)} ran out of turn time.`;
  state.robberPhase = null;
  state.roadBuildingRemaining = undefined;
  delete state.shipTurn;
  delete state.rollSteps;
  state.tradeOffers = [];
  for (const { id } of state.players) state.lastTradeOfferRevision[id] = state.revision;
  state.revision += 1;
  state.turn += 1;
  advancePlayerEffects(state);
  recordTurnTime(state, now);
  state.activeSeat = (state.activeSeat + 1) % state.seatCount;
  state.developmentThisTurn = { activated: false, bought: {}, purchaseIds: [] };
  openRollWindow(state, now);
  return {};
}

function resolvePendingRoll(policy: MatchPolicy, state: MatchState, now: number) {
  state.rollDeadline = undefined;
  state.revision += 1;
  startOrResumeTurn(policy, state, now);
}

export function canRoll(state: MatchState, ownerId: string, now: number, ready: boolean) {
  return canRollBeforeDeadline(ready, state.players[state.activeSeat]?.id, ownerId, state.rollDeadline, now);
}

export function applyRoll(policy: MatchPolicy, state: MatchState, ownerId: string, now: number, ready: boolean): false | CardEffects {
  if (!canRoll(state, ownerId, now, ready)) return false;
  resolvePendingRoll(policy, state, now);
  return {};
}

export function applyEndTurn(state: MatchState, now: number): false | CardEffects {
  if (state.setup) return false;
  return finishTurn(state, now);
}

export function parseTurnAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "end" || command.type === "roll") {
    return { type: command.type };
  }
}

export function nextDeadline(policy: MatchPolicy, state: MatchState) {
  const deadline = Math.min(policy.hooks.deadline(state) ?? Infinity, state.developmentChoiceDeadline ?? Infinity, state.rollDeadline ?? Infinity, state.resourceChoicePhase?.deadline ?? Infinity,
    state.modeChoices?.[0]?.deadline ?? Infinity,
    state.robberPhase?.discardDeadline ?? state.deadline ?? Infinity,
    ...state.tradeOffers.map(({ expiresAt }) => expiresAt));
  return Number.isFinite(deadline) ? deadline : null;
}

// Several deadlines can pass while a room is asleep. Settle every one of them before the room handles
// an arriving command, so the command is checked against the current state. Each step either clears
// a deadline or replaces it with a later one, and the cap only guards against a rule that does neither.
const maxExpiredSteps = 32;

export function advanceExpiredDeadlines(policy: MatchPolicy, state: MatchState, now: number, ready: boolean): CardEffects | undefined {
  let effects: CardEffects | undefined;
  for (let step = 0; step < maxExpiredSteps; step += 1) {
    const next = advanceExpiredDeadline(policy, state, now, ready);
    if (!next) break;
    effects = mergeCardEffects(effects, next);
  }
  return effects;
}

// Process pending rolls first, then feature deadlines, then the active seat's clock.
function advanceExpiredDeadline(policy: MatchPolicy, state: MatchState, now: number, ready: boolean): CardEffects | undefined {
  if (policy.hooks.expire(state, now)) {
    if (ready) startOrResumeTurn(policy, state, now);
    return {};
  }
  if (state.rollDeadline !== undefined && now >= state.rollDeadline) {
    resolvePendingRoll(policy, state, now);
    if (!ready) pauseTurn(state, now);
    return {};
  }
  const purchase = state.developmentPurchase;
  if (purchase && state.deadline !== null && now >= state.deadline) {
    const action = { type: "chooseDevelopmentPurchase", card: purchase.options[0] } as const;
    const effects = applyMatchAction(policy, state, purchase.playerId, action, now, state.revision, false);
    if (!effects) return;
    if (!state.winnerId) finishTurn(state, now, true);
    return effects;
  }
  const remaining = state.tradeOffers.filter(({ expiresAt }) => expiresAt > now);
  const tradesExpired = remaining.length !== state.tradeOffers.length;
  if (tradesExpired) {
    state.tradeOffers = remaining;
    recordActivity(state, "An outstanding trade offer expired.");
    state.revision += 1;
  }
  const discard = expireRobberDiscards(state, now);
  if (discard) {
    recordCardEffects(state, { discard });
    startOrResumeTurn(policy, state, now);
    return { discard };
  }
  const resourceChoicePayouts = expireResourceChoice(policy, state, now);
  if (resourceChoicePayouts) {
    recordCardEffects(state, { resourceChoicePayouts });
    if (ready) startOrResumeTurn(policy, state, now);
    return { resourceChoicePayouts };
  }
  if (state.developmentChoiceDeadline !== undefined && now >= state.developmentChoiceDeadline) {
    const ownerId = state.players[state.activeSeat].id;
    const action = { type: "chooseDevelopment", cards: automaticDevelopmentCards(state, ownerId) } as const;
    const effects = applyMatchAction(policy, state, ownerId, action, now, state.revision, ready);
    if (effects) return effects;
  }
  const answered = expireModeChoice(policy, state, now);
  if (answered) {
    recordCardEffects(state, answered);
    if (ready && !state.winnerId) startOrResumeTurn(policy, state, now);
    return answered;
  }
  if (state.deadline !== null && now >= state.deadline) {
    if (state.setup) return expireSetup(policy, state, now);
    return finishTurn(state, now, true);
  }
  if (tradesExpired) {
    if (ready) startOrResumeTurn(policy, state, now);
    return {};
  }
}

function expireSetup(policy: MatchPolicy, state: MatchState, now: number): CardEffects {
  const ownerId = state.players[state.activeSeat].id;
  activity(state)`${mention(ownerId)} ran out of setup time.`;
  const effects: CardEffects = {};
  const setupIndex = state.setup?.index;
  for (let i = 0; i < 3 && state.setup && state.setup.index === setupIndex && !state.resourceChoicePhase; i += 1) {
    const kind = setupStep(policy, state)?.piece;
    if (!kind) break;
    const { options } = buildOptions(policy, state, rulesForPlayer(state, ownerId), true);
    // A coastal settlement whose land sides are all taken can still launch a ship.
    const placed = kind === "road" && !options.road.length ? "ship" : kind;
    const targets = options[placed];
    if (!targets.length) {
      state.deadline = null;
      state.revision += 1;
      break;
    }
    const target = targets[Math.floor(draw(state) * targets.length)];
    const built = applyMatchAction(policy, state, ownerId, { type: "build", kind: placed, target }, now);
    if (built) Object.assign(effects, built);
  }
  return effects;
}
