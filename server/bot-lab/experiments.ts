// Turns a lab run into games and keeps its score.
import { defaultMatchSettings, type MatchSettings } from "../../shared/match";
import { expansions } from "../../shared/expansions";
import type { CheatId } from "../../shared/cheats";
import type { BotWeights } from "../src/game/bots/botWeights";
import type { GameJob, GameResult, Side } from "./playGame";

export const gameModes = {
  standard: { label: "Standard", settings: { ...defaultMatchSettings, expansionId: "standard" } },
  cheats: { label: "Cheat Mode", settings: { ...defaultMatchSettings, expansionId: "standard", cheatMode: true } },
  ports: { label: "Port Priority", settings: { ...defaultMatchSettings, expansionId: "standard", portPriority: true } },
  seafarers: { label: "Seafarers", settings: { ...defaultMatchSettings, expansionId: "seafarers", winningPoints: 13 } },
} satisfies Record<string, { label: string; settings: MatchSettings }>;
export type GameModeId = keyof typeof gameModes;
export type DiceMode = "random" | "balanced" | "both";

// What games to play. Each pair of games shares a seed with the sides swapped, so board and dice luck cancel out.
export type MatchPlan = {
  modes: GameModeId[];
  seats: number[];
  dice: DiceMode;
  maxGames: number;
  // Stops early once the result is clear either way.
  stopWhenSure: boolean;
  // Shifts the seeds, so a new run sees fresh boards.
  seedOffset: number;
  // Points to win. Left out, each mode keeps its own: 10, or 13 in Seafarers.
  winningPoints?: number;
  // Cheat balance runs turn Cheat Mode on in every game, with only these cheats on offer.
  enabledCheats?: CheatId[];
};

export function pairJobs(plan: MatchPlan, pair: number, sides: [Side, Side], firstId: number): [GameJob, GameJob] {
  const job = gameJob(plan, pair, sides, firstId);
  return [job, { ...job, id: firstId + 1, swapped: true }];
}

// One game of a plan. Index picks the mode, player count, map, dice, and seed in turn.
export function gameJob(plan: MatchPlan, pair: number, sides: [Side, Side], id: number): GameJob {
  const modeId = plan.modes[pair % plan.modes.length];
  const rotation = Math.floor(pair / plan.modes.length);
  const seats = plan.seats[rotation % plan.seats.length];
  const { mapIds } = expansions[gameModes[modeId].settings.expansionId];
  const balancedDice = plan.dice === "both" ? rotation % 2 === 1 : plan.dice === "balanced";
  const settings: MatchSettings = {
    ...gameModes[modeId].settings, mapId: mapIds[Math.floor(rotation / plan.seats.length) % mapIds.length], balancedDice,
    ...(plan.winningPoints && { winningPoints: plan.winningPoints }),
    ...(plan.enabledCheats && { cheatMode: true, separateCheatOffers: true, enabledCheats: plan.enabledCheats }),
  };
  const seed = Math.imul(plan.seedOffset + pair + 1, 2654435761) >>> 0;
  return { id, settings, seats, seed, swapped: false, sides, randomCheats: !!plan.enabledCheats };
}

// Side A's score for one game: positive when A won, scaled so either side winning half its seats' share is even.
export function gameScore(result: GameResult) {
  if (result.winner === null) return 0;
  return result.winner === 0 ? result.seatShare : -result.seatShare;
}

export type Tally = {
  games: number;
  pairs: number;
  aWins: number;
  bWins: number;
  unfinished: number;
  sum: number;
  sumSquares: number;
  turns: number;
  decisions: number;
  ms: number;
  // Look-ahead decisions by a teacher side: how many, how many differed from the normal bot, and their cost.
  teacherDecisions: number;
  teacherChanged: number;
  teacherRollouts: number;
  teacherMs: number;
};

export const emptyTally = (): Tally => ({
  games: 0, pairs: 0, aWins: 0, bWins: 0, unfinished: 0, sum: 0, sumSquares: 0, turns: 0, decisions: 0, ms: 0,
  teacherDecisions: 0, teacherChanged: 0, teacherRollouts: 0, teacherMs: 0,
});

export function addGame(tally: Tally, result: GameResult) {
  tally.games += 1;
  if (result.winner === 0) tally.aWins += 1;
  else if (result.winner === 1) tally.bWins += 1;
  else tally.unfinished += 1;
  tally.turns += result.turns;
  tally.decisions += result.decisions;
  tally.ms += result.ms;
  if (result.teacher) {
    tally.teacherDecisions += result.teacher.decisions;
    tally.teacherChanged += result.teacher.changed;
    tally.teacherRollouts += result.teacher.rollouts;
    tally.teacherMs += result.teacher.ms;
  }
}

// Pairs are scored together: their mean has far less luck in it than single games.
export function addPair(tally: Tally, first: GameResult, second: GameResult) {
  const score = (gameScore(first) + gameScore(second)) / 2;
  tally.pairs += 1;
  tally.sum += score;
  tally.sumSquares += score * score;
}

export type Verdict = "running" | "A better" | "B better" | "no real difference" | "not sure";

export function summary(tally: Tally) {
  const mean = tally.pairs ? tally.sum / tally.pairs : 0;
  const variance = tally.pairs > 1 ? (tally.sumSquares - tally.pairs * mean * mean) / (tally.pairs - 1) : 1;
  const error = Math.sqrt(Math.max(variance, 0) / Math.max(tally.pairs, 1));
  return {
    // A's share of head-to-head wins, from 0 to 1. Plus or minus the margin covers about 95% of outcomes:
    // two standard errors of the score, which is half as wide on the share scale.
    aShare: (1 + mean) / 2,
    margin: error,
    score: mean,
    error,
  };
}

// A clear result needs three standard errors, which a fluke reaches about once in 400 runs. Smaller gaps than
// one point of win share are not worth chasing.
export function verdict(tally: Tally, finished: boolean): Verdict {
  const { score, error } = summary(tally);
  if (tally.pairs >= 60) {
    if (score > 3 * error) return "A better";
    if (score < -3 * error) return "B better";
    if (3 * error < 0.02) return "no real difference";
  }
  return finished ? "not sure" : "running";
}

// How each cheat did. A fair cheat wins its share of games: one in three in a three-player game.
export type CheatTally = { held: number; wins: number; expected: number; variance: number };

export function addCheats(tallies: Partial<Record<CheatId, CheatTally>>, result: GameResult, seats: number) {
  for (const { id, won } of result.cheats ?? []) {
    const tally = tallies[id] ??= { held: 0, wins: 0, expected: 0, variance: 0 };
    const fair = 1 / seats;
    tally.held += 1;
    tally.wins += Number(won);
    tally.expected += fair;
    tally.variance += fair * (1 - fair);
  }
}

export type WeightInfo = { name: keyof BotWeights; value: number; note: string };
