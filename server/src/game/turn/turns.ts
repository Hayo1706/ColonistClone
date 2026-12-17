import type { PortRules } from "../ports/portRules";
import { canRollBeforeDeadline, rollWindowMs } from "../../../../shared/roll";
import { hasTradeResponders } from "../trading";
import { activity, mention, recordActivity, recordCardEffects, recordProduction } from "./activityLog";
import {
  defaultMatchSettings, developmentDeckCounts, dryStreakThreshold, matchConfig, minSetupTurnSeconds, type ActivityLogEntry, type Building, type DevelopmentCard, type DiceRoll, type MatchAction, type MatchPlayer,
  type MatchStatistics, type GameSetupDraft, type MatchSettings, type PlayableDevelopmentCard, type PrivateHand, type ResourceDevelopmentCard, type Road, type TradeOffer,
} from "../../../../shared/match";
import { startingRobberTile, type Board, type BoardPosition } from "../../../../shared/board";
import { recordRollStatistics, recordTurnTime } from "../statistics";
import { distributeResources } from "../resources/production";
import { beginRobberPhase, expireRobberDiscards, robberTargets, type RobberPhase } from "../robber";
import type { AwardHolders } from "../scoring/awards";
import type { CardEffects } from "../cardEffects";
import { beginResourceChoice, expireResourceChoice, type ResourceChoicePhase } from "../resources/resourceChoice";
import { goldRollClaims } from "../resources/gold";
import { settleDryRoll } from "../resources/dryStreak";
import { applyMatchAction } from "./applyMatchAction";
import { buildOptions } from "../building";
import { checkVictory } from "../scoring/scoring";

export type MatchState = {
  board: Board;
  seatCount: number;
  expiresAt?: number;
  awaitingNewGame?: true;
  gameSetupDraft?: GameSetupDraft;
  gameStartRevision?: number;
  godMode?: true;
  playtestBots?: true;
  spectatorIds?: string[];
  players: MatchPlayer[];
  activeSeat: number;
  turn: number;
  turnStartRevision: number;
  deadline: number | null;
  rollDeadline?: number;
  pendingBotAction?: { playerId: string; type: MatchAction["type"]; at: number };
  remainingMs: number;
  roll: DiceRoll | null;
  statistics?: MatchStatistics;
  activeSeatSince?: number;
  rollCounts?: Record<number, number>;
  dryStreaks?: Record<string, number>;
  dryRollRecipients?: string[];
  robber: BoardPosition | null;
  robberPhase: RobberPhase | null;
  robberCardsPlayed: Record<string, number>;
  awardHolders: AwardHolders;
  activityLog?: ActivityLogEntry[];
  developmentChoice: ResourceDevelopmentCard | null;
  resourceChoicePhase?: ResourceChoicePhase;
  roadBuildingRemaining?: number;
  diceBag?: [number, number][];
  developmentThisTurn: { activated: boolean; bought: Partial<Record<PlayableDevelopmentCard, number>>; purchaseIds: string[] };
  tradeOffers: TradeOffer[];
  lastTradeOfferRevision: Record<string, number>;
  revision: number;
  setup: { index: number; vertex: string | null } | null;
  buildings: Building[];
  roads: Road[];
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

export function createMatch(board: Board, settings = defaultMatchSettings, seatCount = matchConfig.seatCount): MatchState {
  return {
    board, seatCount, players: [], activeSeat: 0, turn: 1, turnStartRevision: 0, deadline: null,
    remainingMs: setupTurnMs(settings), roll: null,
    robber: startingRobberTile(board), robberPhase: null, robberCardsPlayed: {}, developmentChoice: null,
    awardHolders: { longestRoad: null, largestArmy: null },
    developmentThisTurn: { activated: false, bought: {}, purchaseIds: [] },
    tradeOffers: [], lastTradeOfferRevision: {},
    revision: 0, setup: { index: 0, vertex: null }, buildings: [], roads: [], hands: {},
    settings, winnerId: null, statistics: { players: {}, turnTimeMs: {} },
    deck: (Object.keys(developmentDeckCounts) as DevelopmentCard[])
      .flatMap((card) => Array<DevelopmentCard>(developmentDeckCounts[card]).fill(card)),
  };
}

export function setupPlacementCount(state: MatchState) {
  return 2 * state.seatCount;
}

export function setupStep(state: MatchState) {
  if (!state.setup) return null;
  const piece = state.setup.vertex === null ? "settlement" : "road";
  return { index: state.setup.index, total: setupPlacementCount(state), piece } as const;
}

export function recordSetupSettlement(state: MatchState, vertex: string) {
  if (!state.setup) return false;
  state.setup.vertex = vertex;
  return state.setup.index >= state.seatCount;
}

export function advanceSetup(state: MatchState, now: number) {
  if (!state.setup) return;
  recordTurnTime(state, now);
  const next = state.setup.index + 1;
  const seats = state.seatCount;
  const total = setupPlacementCount(state);
  state.deadline = null;

  // Setup runs forward through the seats, then back to the first seat.
  if (next === total) {
    state.setup = null;
    state.activeSeat = 0;
    checkVictory(state, now);
    if (!state.winnerId) openRollWindow(state, now);
    return;
  }
  state.setup = { index: next, vertex: null };
  state.remainingMs = setupTurnMs(state.settings);
  state.activeSeat = next < seats ? next : total - next - 1;
  startOrResumeTurn(state, now);
}

function rollDice(state: MatchState): DiceRoll {
  let dice: [number, number];
  if (state.settings.balancedDice) {
    if (!state.diceBag?.length) {
      state.diceBag = Array.from({ length: 36 }, (_, i) => [1 + Math.floor(i / 6), 1 + i % 6]);
    }
    [dice] = state.diceBag.splice(Math.floor(Math.random() * state.diceBag.length), 1);
  } else {
    dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
  }
  return { dice, total: dice[0] + dice[1], turn: state.turn };
}

export function waitingForTrade(state: MatchState) {
  return state.tradeOffers.some((offer) => hasTradeResponders(state, offer)) && !state.robberPhase && !state.developmentChoice && !state.resourceChoicePhase && !state.roadBuildingRemaining;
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

function applyTurnRoll(state: MatchState, now: number) {
  state.turnStartRevision = state.revision;
  const roll = rollDice(state);
  state.roll = roll;
  activity(state)`${mention(state.players[state.activeSeat]?.id)} rolled ${roll.total} (${roll.dice.join(" + ")}).`;
  state.rollCounts ??= {};
  state.rollCounts[roll.total] = (state.rollCounts[roll.total] ?? 0) + 1;
  recordRollStatistics(state, roll.total);
  if (roll.total === 7) {
    state.robberPhase = beginRobberPhase(state, now);
    return;
  }

  roll.payouts = distributeResources(state, roll.total);
  recordProduction(state, roll.payouts);
  if (dryStreakThreshold(state.settings)) state.dryRollRecipients = roll.payouts.map(({ playerId }) => playerId);
  beginResourceChoice(state, goldRollClaims(state, roll.total), now);
}

export function startOrResumeTurn(state: MatchState, now: number) {
  if (state.awaitingNewGame || state.developmentChoice || state.resourceChoicePhase || state.rollDeadline !== undefined) return;
  if (state.setup) {
    if (state.statistics) state.statistics.startedAt ??= now;
    if (state.statistics?.turnTimeMs) state.activeSeatSince ??= now;
    state.deadline ??= now + state.remainingMs;
    return;
  }
  if (state.roll?.turn !== state.turn) {
    applyTurnRoll(state, now);
    if (state.resourceChoicePhase) return;
  }
  beginResourceChoice(state, settleDryRoll(state), now, "dryStreak");
  if (state.resourceChoicePhase) return;
  if (state.robberPhase) {
    if (state.robberPhase.discardDeadline !== null) return;
    if (!state.robberPhase.victims?.length && robberTargets(state).length === 0) state.robberPhase = null;
  }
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
  state.tradeOffers = [];
  for (const { id } of state.players) state.lastTradeOfferRevision[id] = state.revision;
  state.revision += 1;
  state.turn += 1;
  recordTurnTime(state, now);
  state.activeSeat = (state.activeSeat + 1) % state.seatCount;
  state.developmentThisTurn = { activated: false, bought: {}, purchaseIds: [] };
  openRollWindow(state, now);
  return {};
}

function resolvePendingRoll(state: MatchState, now: number) {
  state.rollDeadline = undefined;
  state.revision += 1;
  startOrResumeTurn(state, now);
}

export function canRoll(state: MatchState, ownerId: string, now: number, ready: boolean) {
  return canRollBeforeDeadline(ready, state.players[state.activeSeat]?.id, ownerId, state.rollDeadline, now);
}

export function applyRoll(state: MatchState, ownerId: string, now: number, ready: boolean): false | CardEffects {
  if (!canRoll(state, ownerId, now, ready)) return false;
  resolvePendingRoll(state, now);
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

export function nextDeadline(state: MatchState) {
  const deadline = Math.min(state.rollDeadline ?? Infinity, state.resourceChoicePhase?.deadline ?? Infinity,
    state.robberPhase?.discardDeadline ?? state.deadline ?? Infinity,
    ...state.tradeOffers.map(({ expiresAt }) => expiresAt ?? Infinity));
  return Number.isFinite(deadline) ? deadline : null;
}

// Process pending rolls first, then feature deadlines, then the active seat's clock.
export function advanceExpiredDeadline(ports: PortRules, state: MatchState, now: number, ready: boolean): CardEffects | undefined {
  if (state.rollDeadline !== undefined && now >= state.rollDeadline) {
    resolvePendingRoll(state, now);
    if (!ready) pauseTurn(state, now);
    return {};
  }
  const remaining = state.tradeOffers.filter(({ expiresAt }) => expiresAt === undefined || expiresAt > now);
  const tradesExpired = remaining.length !== state.tradeOffers.length;
  if (tradesExpired) {
    state.tradeOffers = remaining;
    recordActivity(state, "An outstanding trade offer expired.");
    state.revision += 1;
  }
  const discard = expireRobberDiscards(state, now);
  if (discard) {
    recordCardEffects(state, { discard });
    startOrResumeTurn(state, now);
    return { discard };
  }
  const resourceChoicePayouts = expireResourceChoice(state, now);
  if (resourceChoicePayouts) {
    recordCardEffects(state, { resourceChoicePayouts });
    if (ready) startOrResumeTurn(state, now);
    return { resourceChoicePayouts };
  }
  if (state.deadline !== null && now >= state.deadline) {
    if (state.setup) return expireSetup(ports, state, now);
    return finishTurn(state, now, true);
  }
  if (tradesExpired) {
    if (ready) startOrResumeTurn(state, now);
    return {};
  }
}

function expireSetup(ports: PortRules, state: MatchState, now: number): CardEffects {
  const ownerId = state.players[state.activeSeat].id;
  activity(state)`${mention(ownerId)} ran out of setup time.`;
  const effects: CardEffects = {};
  for (let i = 0; i < 2 && state.setup && !state.resourceChoicePhase; i += 1) {
    const kind = state.setup.vertex === null ? "settlement" : "road";
    const targets = buildOptions(state, ownerId, true).options[kind];
    if (!targets.length) {
      state.deadline = null;
      state.revision += 1;
      break;
    }
    const target = targets[Math.floor(Math.random() * targets.length)];
    const placed = applyMatchAction(ports, state, ownerId, { type: "build", kind, target }, now);
    if (placed) Object.assign(effects, placed);
    if (kind === "road") break;
  }
  return effects;
}
