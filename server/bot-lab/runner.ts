// Runs comparisons and tuning sweeps on the game pool and keeps the live state the dashboard shows.
import type { BotWeights } from "../src/game/bots/botWeights";
import { defaultBotWeights } from "../src/game/bots/botWeights";
import type { BotDifficulty } from "../../shared/match";
import type { CheatId } from "../../shared/cheats";
import {
  addCheats, addGame, addPair, gameJob, type CheatTally, emptyTally, gameModes, pairJobs, summary, verdict,
  type GameModeId, type MatchPlan, type Tally, type Verdict,
} from "./experiments";
import { Cancelled, type GamePool } from "./pool";
import type { GameResult, Side } from "./playGame";
import type { EvolveState } from "./evolve";

export type CompareState = {
  label: string;
  sides: [Side, Side];
  tally: Tally;
  byMode: Partial<Record<GameModeId, Tally>>;
  bySeats: Record<number, Tally>;
  // A's score after each pair, for the chart.
  history: { games: number; score: number; error: number }[];
  verdict: Verdict;
  startedAt: number;
  endedAt?: number;
};

export type TuneRow = { weight: keyof BotWeights; from: number; to: number; aShare: number; margin: number; games: number; verdict: Verdict; kept: boolean };

export type TuneConfig = { weights: (keyof BotWeights)[]; step: number; rounds: number; difficulty: BotDifficulty };

export type CheatBalance = {
  difficulty: BotDifficulty;
  tally: Tally;
  cheats: Partial<Record<CheatId, CheatTally>>;
  bySeats: Record<number, Partial<Record<CheatId, CheatTally>>>;
  startedAt: number;
  endedAt?: number;
};

export type LabRun = {
  id: number;
  kind: "compare" | "tune" | "cheats" | "evolve";
  status: "running" | "stopping" | "stopped" | "done" | "failed";
  plan: MatchPlan;
  compares: CompareState[];
  tune?: TuneConfig & { tuned: Partial<BotWeights>; rows: TuneRow[]; round: number };
  balance?: CheatBalance;
  evolve?: EvolveState;
  error?: string;
};

let nextJobId = 1;

// Plays pairs until the plan's game limit, or until the result is clear when the plan allows stopping early.
export async function runCompare(pool: GamePool, run: LabRun, label: string, sides: [Side, Side], changed: () => void) {
  const compare: CompareState = {
    label, sides, tally: emptyTally(), byMode: {}, bySeats: {}, history: [], verdict: "running", startedAt: Date.now(),
  };
  run.compares.push(compare);
  const { plan } = run;
  const totalPairs = Math.max(1, Math.ceil(plan.maxGames / 2));
  const live = () => run.status === "running" && compare.verdict === "running";
  let nextPair = 0;
  let pending = 0;

  await new Promise<void>((finish, fail) => {
    const settle = () => {
      if (pending === 0 && (!live() || nextPair >= totalPairs)) {
        if (compare.verdict === "running") compare.verdict = verdict(compare.tally, true);
        compare.endedAt = Date.now();
        finish();
      }
    };
    const startPair = () => {
      const pair = nextPair;
      nextPair += 1;
      const jobs = pairJobs(plan, pair, sides, nextJobId);
      nextJobId += 2;
      const modeId = plan.modes[pair % plan.modes.length];
      const seats = jobs[0].seats;
      pending += 1;
      Promise.all(jobs.map((job) => pool.play(job))).then(([first, second]) => {
        pending -= 1;
        if (run.status === "running" && compare.verdict === "running") record(first, second, modeId, seats);
        topUp();
        settle();
      }, (error: Error) => {
        pending -= 1;
        if (error instanceof Cancelled) settle();
        else fail(error);
      });
    };
    const record = (first: GameResult, second: GameResult, modeId: GameModeId, seats: number) => {
      for (const tally of [compare.tally, compare.byMode[modeId] ??= emptyTally(), compare.bySeats[seats] ??= emptyTally()]) {
        addGame(tally, first);
        addGame(tally, second);
        addPair(tally, first, second);
      }
      const { score, error } = summary(compare.tally);
      compare.history.push({ games: compare.tally.games, score, error });
      // Thins out older points so long runs stay quick to send and draw.
      if (compare.history.length > 600) compare.history = compare.history.filter((_, index) => index % 2 === 1);
      if (plan.stopWhenSure) {
        const result = verdict(compare.tally, false);
        if (result !== "running") {
          compare.verdict = result;
          pool.clearQueue();
        }
      }
      changed();
    };
    // Keeps a little more work queued than there are threads, so no thread waits.
    const topUp = () => {
      while (live() && nextPair < totalPairs && pool.busy < pool.size * 2) startPair();
    };
    topUp();
    settle();
  });
  return compare;
}

export async function runComparison(pool: GamePool, run: LabRun, sides: [Side, Side], changed: () => void) {
  const describe = (side: Side) => `${side.difficulty}${Object.keys(side.weights).length ? " (changed)" : ""}`;
  await runCompare(pool, run, `A ${describe(sides[0])} vs B ${describe(sides[1])}`, sides, changed);
}

// Nudges each chosen weight up, then down, against the current best, and keeps any change that clearly wins.
export async function runTuning(pool: GamePool, run: LabRun, changed: () => void) {
  const tune = run.tune!;
  for (tune.round = 1; tune.round <= tune.rounds && run.status === "running"; tune.round += 1) {
    let improved = false;
    for (const weight of tune.weights) {
      for (const direction of [1, -1]) {
        if (run.status !== "running") return;
        const from = tune.tuned[weight] ?? defaultBotWeights[weight];
        const to = from === 0 ? direction * tune.step : Number((from * (1 + direction * tune.step)).toFixed(4));
        const candidate = { ...tune.tuned, [weight]: to };
        const sides: [Side, Side] = [{ difficulty: tune.difficulty, weights: candidate }, { difficulty: tune.difficulty, weights: tune.tuned }];
        run.plan = { ...run.plan, seedOffset: run.plan.seedOffset + 100_000 };
        const compare = await runCompare(pool, run, `${weight} ${from} → ${to}`, sides, changed);
        if (run.status !== "running") return;
        const { aShare, margin } = summary(compare.tally);
        const kept = compare.verdict === "A better";
        tune.rows.push({ weight, from, to, aShare, margin, games: compare.tally.games, verdict: compare.verdict, kept });
        // Only the latest comparisons are kept in full, so a long sweep stays light.
        if (run.compares.length > 3) run.compares.splice(0, run.compares.length - 3);
        changed();
        if (kept) {
          tune.tuned = candidate;
          improved = true;
          break;
        }
      }
    }
    if (!improved) break;
  }
}

// Every bot takes a random cheat, and each cheat's wins are counted against a fair share.
export async function runCheatBalance(pool: GamePool, run: LabRun, changed: () => void) {
  const balance = run.balance!;
  const side: Side = { difficulty: balance.difficulty, weights: {} };
  const { plan } = run;
  let next = 0;
  let pending = 0;
  await new Promise<void>((finish, fail) => {
    const live = () => run.status === "running";
    const settle = () => {
      if (pending === 0 && (!live() || next >= plan.maxGames)) {
        balance.endedAt = Date.now();
        finish();
      }
    };
    const topUp = () => {
      while (live() && next < plan.maxGames && pool.busy < pool.size * 2) {
        const job = gameJob(plan, next, [side, side], nextJobId);
        next += 1;
        nextJobId += 1;
        pending += 1;
        pool.play(job).then((result) => {
          pending -= 1;
          if (live()) {
            addGame(balance.tally, result);
            addCheats(balance.cheats, result, job.seats);
            addCheats(balance.bySeats[job.seats] ??= {}, result, job.seats);
            changed();
          }
          topUp();
          settle();
        }, (error: Error) => {
          pending -= 1;
          if (error instanceof Cancelled) settle();
          else fail(error);
        });
      }
    };
    topUp();
    settle();
  });
}

export const modeLabels = Object.fromEntries(Object.entries(gameModes).map(([id, { label }]) => [id, label]));
