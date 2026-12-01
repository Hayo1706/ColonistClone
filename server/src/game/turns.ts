import {
  defaultMatchSettings, developmentDeckCounts, dryStreakThreshold, type Building, type DevelopmentCard, type DiceRoll, type MatchPlayer,
  type MatchSettings, type PlayableDevelopmentCard, type PrivateHand, type ResourceDevelopmentCard, type Road, type TradeOffer,
} from "../../../shared/match";
import { startingRobberTile, type Board, type BoardPosition } from "../../../shared/board";
import { distributeResources } from "./production";
import { beginRobberPhase, robberTargets, type RobberPhase } from "./robber";
import type { AwardHolders } from "./awards";
import type { CardEffects } from "./cardEffects";
import { beginGoldChoice, goldRollClaims, type GoldPhase } from "./gold";
import { settleDryRoll } from "./dryStreak";

export type MatchState = {
  board: Board;
  players: MatchPlayer[];
  activeSeat: number;
  turn: number;
  turnStartRevision: number;
  deadline: number | null;
  rollDeadline?: number;
  remainingMs: number;
  roll: DiceRoll | null;
  rollCounts?: Record<number, number>;
  dryStreaks?: Record<string, number>;
  dryRollRecipients?: string[];
  robber: BoardPosition | null;
  robberPhase: RobberPhase | null;
  robberCardsPlayed: Record<string, number>;
  awardHolders: AwardHolders;
  developmentChoice: ResourceDevelopmentCard | null;
  goldPhase?: GoldPhase;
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

export function createMatch(board: Board, settings = defaultMatchSettings): MatchState {
  return {
    board, players: [], activeSeat: 0, turn: 1, turnStartRevision: 0, deadline: null,
    remainingMs: settings.turnSeconds * 1000, roll: null,
    robber: startingRobberTile(board), robberPhase: null, robberCardsPlayed: {}, developmentChoice: null,
    awardHolders: { longestRoad: null, largestArmy: null },
    developmentThisTurn: { activated: false, bought: {}, purchaseIds: [] },
    tradeOffers: [], lastTradeOfferRevision: {},
    revision: 0, setup: { index: 0, vertex: null }, buildings: [], roads: [], hands: {},
    settings, winnerId: null,
    deck: (Object.keys(developmentDeckCounts) as DevelopmentCard[])
      .flatMap((card) => Array<DevelopmentCard>(developmentDeckCounts[card]).fill(card)),
  };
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
  return state.tradeOffers.length > 0 && !state.robberPhase && !state.developmentChoice && !state.goldPhase && !state.roadBuildingRemaining;
}

export function turnClockOpen(state: MatchState, now: number) {
  return state.deadline === null ? waitingForTrade(state) : now < state.deadline;
}

export function pauseTurn(state: MatchState, now: number) {
  if (state.deadline === null) return;
  state.remainingMs = Math.max(0, state.deadline - now);
  state.deadline = null;
}

export function startOrResumeTurn(state: MatchState, now: number) {
  if (state.developmentChoice || state.goldPhase || state.rollDeadline !== undefined) return;
  if (state.setup) {
    state.deadline ??= now + state.remainingMs;
    return;
  }
  if (state.roll?.turn !== state.turn) {
    state.turnStartRevision = state.revision;
    state.roll = rollDice(state);
    state.rollCounts ??= {};
    state.rollCounts[state.roll.total] = (state.rollCounts[state.roll.total] ?? 0) + 1;
    if (state.roll.total === 7) state.robberPhase = beginRobberPhase(state, now);
    else {
      state.roll.payouts = distributeResources(state, state.roll.total);
      if (dryStreakThreshold(state.settings)) state.dryRollRecipients = state.roll.payouts.map(({ playerId }) => playerId);
      beginGoldChoice(state, goldRollClaims(state, state.roll.total), now);
      if (state.goldPhase) return;
    }
  }
  beginGoldChoice(state, settleDryRoll(state), now, "dryStreak");
  if (state.goldPhase) return;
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

export function finishTurn(state: MatchState, now: number): CardEffects {
  state.robberPhase = null;
  state.roadBuildingRemaining = undefined;
  state.tradeOffers = [];
  for (const { id } of state.players) state.lastTradeOfferRevision[id] = state.revision;
  state.revision += 1;
  state.turn += 1;
  state.activeSeat = (state.activeSeat + 1) % state.players.length;
  state.developmentThisTurn = { activated: false, bought: {}, purchaseIds: [] };
  state.remainingMs = state.settings.turnSeconds * 1000;
  state.deadline = null;
  state.rollDeadline = now + 5000;
  return {};
}

export function resolvePendingRoll(state: MatchState, now: number) {
  state.rollDeadline = undefined;
  state.revision += 1;
  startOrResumeTurn(state, now);
}

