// Searches for better weights with a population: every member is the current champion with many weights
// pushed at random. Members play the champion, the best are kept and bred, and any member that looks better
// must then beat the champion again on fresh boards before it takes the champion's place.
import { defaultBotWeights, type BotWeights } from "../src/game/bots/botWeights";
import type { BotDifficulty } from "../../shared/match";
import { addGame, addPair, emptyTally, pairJobs, summary, type MatchPlan, type Tally } from "./experiments";
import { Cancelled, type GamePool } from "./pool";
import type { GameResult, Side } from "./playGame";
import type { LabRun } from "./runner";

export type EvolveConfig = {
  difficulty: BotDifficulty;
  weights: (keyof BotWeights)[];
  population: number;
  // Games each member plays against the champion per generation.
  gamesPerMember: number;
  // Typical size of a random push, as a share of the weight: 0.2 moves a weight about 20% either way.
  mutation: number;
  // Share of the chosen weights pushed in each new member.
  mutateShare: number;
  generations: number;
  // Every this many generations, the best member is checked against the champion on fresh boards.
  verifyEvery: number;
};

export type Member = {
  id: number;
  weights: Partial<BotWeights>;
  tally: Tally;
  born: number;
  // How the member came about, for the table.
  origin: string;
};

export type Verification = { generation: number; memberId: number; aShare: number; margin: number; games: number; verdict: string; accepted: boolean };

export type EvolveState = EvolveConfig & {
  generation: number;
  sigma: number;
  champion: Partial<BotWeights>;
  // Every win of a champion over the one before, so the overall gain can be seen.
  championships: number;
  members: Member[];
  progress: { generation: number; best: number; mean: number; sigma: number }[];
  verifications: Verification[];
  phase: string;
};

let nextMemberId = 1;

// A normal random number, for pushes that are small most of the time and large now and then.
function gaussian() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

const valueOf = (weights: Partial<BotWeights>, name: keyof BotWeights) => weights[name] ?? defaultBotWeights[name];

function mutate(state: EvolveState, weights: Partial<BotWeights>) {
  const result = { ...weights };
  const chosen = state.weights.filter(() => Math.random() < state.mutateShare);
  if (!chosen.length) chosen.push(state.weights[Math.floor(Math.random() * state.weights.length)]);
  for (const name of chosen) {
    // Pushes are multiplied in, so every weight moves by about the same share of itself. A weight at 0 is a
    // switched-off behaviour: a push switches it on at a small strength, which later pushes can grow.
    const value = valueOf(weights, name);
    result[name] = Number((value ? value * Math.exp(gaussian() * state.sigma) : Math.abs(gaussian()) * state.sigma).toPrecision(4));
  }
  return result;
}

// Takes each weight from either parent.
function cross(state: EvolveState, a: Partial<BotWeights>, b: Partial<BotWeights>) {
  const child: Partial<BotWeights> = { ...a };
  for (const name of state.weights) if (Math.random() < 0.5) child[name] = valueOf(b, name);
  return child;
}

function member(weights: Partial<BotWeights>, born: number, origin: string): Member {
  return { id: nextMemberId++, weights, tally: emptyTally(), born, origin };
}

export const fitness = (m: Member) => m.tally.pairs ? summary(m.tally).aShare : 0.5;
// A cautious score: survivors with more games are trusted more than a lucky newcomer.
const cautious = (m: Member) => m.tally.pairs ? summary(m.tally).aShare - summary(m.tally).margin / 2 : 0.5;

function seedPopulation(state: EvolveState) {
  state.members = [];
  while (state.members.length < state.population) state.members.push(member(mutate(state, state.champion), state.generation, "random push"));
}

export function startEvolve(config: EvolveConfig, start: Partial<BotWeights>): EvolveState {
  const state: EvolveState = {
    ...config, generation: 0, sigma: config.mutation, champion: start, championships: 0, members: [], progress: [], verifications: [], phase: "starting",
  };
  seedPopulation(state);
  return state;
}

// Plays the given pairs for every member at once, so all threads stay busy.
async function playPairs(pool: GamePool, run: LabRun, entries: { sides: [Side, Side]; tally: Tally }[], plan: MatchPlan, pairs: number, changed: () => void) {
  let jobId = 1_000_000_000 + Math.floor(Math.random() * 1e8);
  const work: Promise<void>[] = [];
  for (const entry of entries) {
    for (let pair = 0; pair < pairs; pair += 1) {
      const jobs = pairJobs(plan, pair, entry.sides, jobId);
      jobId += 2;
      work.push(Promise.all(jobs.map((job) => pool.play(job))).then(([first, second]: GameResult[]) => {
        if (run.status !== "running") return;
        addGame(entry.tally, first);
        addGame(entry.tally, second);
        addPair(entry.tally, first, second);
        changed();
      }, (error: Error) => {
        if (!(error instanceof Cancelled)) throw error;
      }));
    }
  }
  await Promise.all(work);
}

export async function runEvolve(pool: GamePool, run: LabRun, verify: (sides: [Side, Side], label: string) => Promise<{ aShare: number; margin: number; games: number; verdict: string }>, changed: () => void) {
  const state = run.evolve!;
  const side = (weights: Partial<BotWeights>): Side => ({ difficulty: state.difficulty, weights });
  for (state.generation = 1; state.generation <= state.generations && run.status === "running"; state.generation += 1) {
    // Every generation plays new boards, the same ones for every member, so members are compared fairly.
    state.phase = `generation ${state.generation}: playing`;
    const plan = { ...run.plan, seedOffset: run.plan.seedOffset + state.generation * 7919 };
    const champion = side(state.champion);
    await playPairs(pool, run, state.members.map((m) => ({ sides: [side(m.weights), champion] as [Side, Side], tally: m.tally })),
      plan, Math.max(1, Math.round(state.gamesPerMember / 2)), changed);
    if (run.status !== "running") return;

    const ranked = [...state.members].sort((a, b) => cautious(b) - cautious(a));
    const shares = state.members.map(fitness);
    state.progress.push({ generation: state.generation, best: fitness(ranked[0]), mean: shares.reduce((a, b) => a + b, 0) / shares.length, sigma: state.sigma });

    // A member that looks clearly better gets a fresh test before it replaces the champion.
    const best = ranked[0];
    const { aShare, margin } = summary(best.tally);
    const due = state.generation % state.verifyEvery === 0 || state.generation === state.generations;
    if (due && aShare - margin > 0.5) {
      state.phase = `generation ${state.generation}: checking member #${best.id} on fresh boards`;
      changed();
      const check = await verify([side(best.weights), champion], `Check #${best.id} vs champion`);
      if (run.status !== "running") return;
      const accepted = check.verdict === "A better";
      state.verifications.push({ generation: state.generation, memberId: best.id, ...check, accepted });
      if (accepted) {
        state.champion = { ...best.weights };
        state.championships += 1;
        // Scores so far were against the old champion, so the search starts again around the new one.
        seedPopulation(state);
        state.sigma = state.mutation;
        changed();
        continue;
      }
    }

    // The best quarter survive. The rest are replaced by children of survivors, or of the champion itself,
    // with random pushes.
    state.phase = `generation ${state.generation}: breeding`;
    const survivors = ranked.slice(0, Math.max(2, Math.round(state.population / 4)));
    const parents = [...survivors, member(state.champion, state.generation, "champion")];
    const pick = () => parents[Math.floor(Math.random() * parents.length)];
    const children: Member[] = [];
    while (survivors.length + children.length < state.population) {
      const parent = pick();
      const mate = pick();
      const crossed = Math.random() < 0.5 && mate !== parent;
      children.push(member(mutate(state, crossed ? cross(state, parent.weights, mate.weights) : parent.weights), state.generation,
        `${crossed ? `${name(parent)} × ${name(mate)}` : `push of ${name(parent)}`}`));
    }
    state.members = [...survivors, ...children];
    // Pushes shrink as the search settles, but never below a quarter of the start.
    state.sigma = Math.max(state.mutation / 4, state.sigma * 0.93);
    changed();
  }
  state.generation = Math.min(state.generation, state.generations);
  state.phase = "done";
}

const name = (m: Member) => m.origin === "champion" ? "champion" : `#${m.id}`;
