// The bot lab: plays bot-vs-bot matches on every core and shows the results live in the browser.
// Run it from the server folder with `npm.cmd run bot-lab`, then open http://localhost:5199.
import { createServer, type ServerResponse } from "node:http";
import { availableParallelism } from "node:os";
import { botDifficulties, type BotDifficulty } from "../../shared/match";
import { defaultBotWeights, type BotWeights } from "../src/game/bots/botWeights";
import dashboard from "./dashboard.html";
import { gameModes, type GameModeId, type MatchPlan } from "./experiments";
import type { Side } from "./playGame";
import { GamePool } from "./pool";
import { modeLabels, runCheatBalance, runCompare, runComparison, runTuning, type LabRun, type TuneConfig } from "./runner";
import { runEvolve, startEvolve } from "./evolve";
import { emptyTally, summary } from "./experiments";
import { cheatIds, cheats, isCheatId } from "../../shared/cheats";
import { readWeights, writeWeights } from "./weightsFile";

const port = Number(process.env.BOT_LAB_PORT) || 5199;
const cores = availableParallelism();
let pool: GamePool | undefined;
let run: LabRun | undefined;
const history: LabRun[] = [];
const listeners = new Set<ServerResponse>();
let nextRunId = 1;

// Sends the live state to every open dashboard, at most a few times a second.
let sendTimer: NodeJS.Timeout | undefined;
function changed() {
  sendTimer ??= setTimeout(() => {
    sendTimer = undefined;
    const message = `data: ${JSON.stringify({ run, history: history.map(brief) })}\n\n`;
    for (const listener of listeners) listener.write(message);
  }, 250);
}

function brief(past: LabRun) {
  const last = past.compares.at(-1);
  return { id: past.id, kind: past.kind, status: past.status, label: past.balance ? "Cheat balance" : last?.label, tally: past.balance?.tally ?? last?.tally, verdict: last?.verdict, tune: past.tune && { tuned: past.tune.tuned, kept: past.tune.rows.filter(({ kept }) => kept).length },
    evolve: past.evolve && { generation: past.evolve.generation, championships: past.evolve.championships } };
}

const weightNames = new Set(Object.keys(defaultBotWeights));
const validWeights = (value: unknown): Partial<BotWeights> => Object.fromEntries(Object.entries(value ?? {})
  .filter(([name, number]) => weightNames.has(name) && typeof number === "number" && Number.isFinite(number)));
const validDifficulty = (value: unknown): BotDifficulty => botDifficulties.includes(value as BotDifficulty) ? value as BotDifficulty : "hard";

function validPlan(body: Record<string, unknown>): MatchPlan {
  const modes = (Array.isArray(body.modes) ? body.modes : []).filter((id): id is GameModeId => id in gameModes);
  const seats = (Array.isArray(body.seats) ? body.seats : []).map(Number).filter((count) => count >= 2 && count <= 8);
  return {
    modes: modes.length ? modes : ["standard"],
    seats: seats.length ? seats : [4],
    dice: body.dice === "random" || body.dice === "balanced" ? body.dice : "both",
    maxGames: Math.min(1_000_000, Math.max(2, Math.floor(Number(body.maxGames) || 1000))),
    stopWhenSure: body.stopWhenSure !== false,
    seedOffset: Math.floor(Number(body.seedOffset)) || Math.floor(Math.random() * 1e9),
    winningPoints: Number(body.winningPoints) >= 3 && Number(body.winningPoints) <= 30 ? Math.floor(Number(body.winningPoints)) : undefined,
  };
}

async function start(body: Record<string, unknown>) {
  if (run && (run.status === "running" || run.status === "stopping")) throw new Error("A run is already going. Stop it first.");
  const threads = Math.min(cores, Math.max(1, Math.floor(Number(body.threads)) || Math.max(1, cores - 1)));
  if (pool?.size !== threads) {
    pool?.close();
    pool = new GamePool(threads);
  }
  const kind = body.kind === "tune" || body.kind === "cheats" || body.kind === "evolve" ? body.kind : "compare";
  const plan = validPlan(body);
  if (kind === "cheats") {
    plan.enabledCheats = (Array.isArray(body.cheats) ? body.cheats : cheatIds).filter(isCheatId);
    if (plan.enabledCheats.length < 3) throw new Error("Pick at least three cheats: the draft offers three.");
    // Cheat Mode is already on in every mode, so the plain Cheat Mode entry would repeat Standard.
    if (plan.modes.length > 1) plan.modes = plan.modes.filter((id) => id !== "cheats");
  }
  const current: LabRun = { id: nextRunId++, kind, status: "running", plan, compares: [] };
  run = current;
  history.unshift(current);
  if (history.length > 30) history.pop();
  if (kind === "tune") {
    const tune = body.tune as Record<string, unknown> | undefined;
    const config: TuneConfig = {
      weights: (Array.isArray(tune?.weights) ? tune.weights : []).filter((name): name is keyof BotWeights => weightNames.has(name)),
      step: Math.min(0.9, Math.max(0.01, Number(tune?.step) || 0.15)),
      rounds: Math.min(50, Math.max(1, Math.floor(Number(tune?.rounds)) || 2)),
      difficulty: validDifficulty(tune?.difficulty),
    };
    if (!config.weights.length) throw new Error("Pick at least one weight to tune.");
    current.tune = { ...config, tuned: validWeights(tune?.start), rows: [], round: 0 };
  }
  const sides = (Array.isArray(body.sides) ? body.sides : []).slice(0, 2).map((side: Record<string, unknown>): Side => ({
    difficulty: validDifficulty(side?.difficulty), weights: validWeights(side?.weights),
  }));
  if (kind === "cheats") {
    current.balance = { difficulty: validDifficulty(body.cheatDifficulty), tally: emptyTally(), cheats: {}, bySeats: {}, startedAt: Date.now() };
  }
  if (kind === "evolve") {
    const evolve = body.evolve as Record<string, unknown> | undefined;
    const number = (value: unknown, low: number, high: number, fallback: number) => Math.min(high, Math.max(low, Number(value) || fallback));
    const weights = (Array.isArray(evolve?.weights) ? evolve.weights : []).filter((name): name is keyof BotWeights => weightNames.has(name));
    if (!weights.length) throw new Error("Pick at least one weight to evolve.");
    current.evolve = startEvolve({
      difficulty: validDifficulty(evolve?.difficulty),
      weights,
      population: Math.round(number(evolve?.population, 4, 64, 12)),
      gamesPerMember: Math.round(number(evolve?.gamesPerMember, 2, 2000, 40)),
      mutation: number(evolve?.mutation, 0.01, 2, 0.2),
      mutateShare: number(evolve?.mutateShare, 0.01, 1, 0.5),
      generations: Math.round(number(evolve?.generations, 1, 1000, 30)),
      verifyEvery: Math.round(number(evolve?.verifyEvery, 1, 100, 3)),
    }, validWeights(evolve?.start));
  }
  // A check on fresh boards, stopping as soon as the result is clear.
  const verify = async (sides: [Side, Side], label: string) => {
    const plan = current.plan;
    current.plan = { ...plan, stopWhenSure: true, seedOffset: plan.seedOffset + 500_000_000 + current.compares.length * 100_000 };
    const compare = await runCompare(pool!, current, label, sides, changed);
    current.plan = plan;
    if (current.compares.length > 3) current.compares.splice(0, current.compares.length - 3);
    const { aShare, margin } = summary(compare.tally);
    return { aShare, margin, games: compare.tally.games, verdict: compare.verdict };
  };
  const work = kind === "evolve" ? runEvolve(pool, current, verify, changed) : kind === "cheats" ? runCheatBalance(pool, current, changed) : kind === "tune" ? runTuning(pool, current, changed)
    : runComparison(pool, current, [sides[0] ?? { difficulty: "hard", weights: {} }, sides[1] ?? { difficulty: "hard", weights: {} }], changed);
  work.then(() => {
    current.status = current.status === "running" ? "done" : "stopped";
  }, (error: Error) => {
    current.status = "failed";
    current.error = String(error.stack ?? error);
    console.error(error);
  }).finally(changed);
  changed();
}

function readBody(request: import("node:http").IncomingMessage) {
  return new Promise<Record<string, unknown>>((done, fail) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => {
      try { done(text ? JSON.parse(text) : {}); } catch (error) { fail(error); }
    });
  });
}

const server = createServer(async (request, response) => {
  const reply = (status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
  };
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && url.pathname === "/") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(dashboard);
    } else if (request.method === "GET" && url.pathname === "/api/info") {
      reply(200, { cores, threads: pool?.size ?? Math.max(1, cores - 1), difficulties: botDifficulties, modes: modeLabels, weights: readWeights(),
        cheats: Object.fromEntries(cheatIds.map((id) => [id, cheats[id].name])) });
    } else if (request.method === "GET" && url.pathname === "/api/events") {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      response.write(`data: ${JSON.stringify({ run, history: history.map(brief) })}\n\n`);
      listeners.add(response);
      request.on("close", () => listeners.delete(response));
    } else if (request.method === "POST" && url.pathname === "/api/start") {
      await start(await readBody(request));
      reply(200, { ok: true });
    } else if (request.method === "POST" && url.pathname === "/api/stop") {
      if (run?.status === "running") {
        run.status = "stopping";
        pool?.clearQueue();
        changed();
      }
      reply(200, { ok: true });
    } else if (request.method === "POST" && url.pathname === "/api/save-weights") {
      const changes = validWeights((await readBody(request)).weights);
      writeWeights(changes);
      reply(200, { ok: true, saved: Object.keys(changes) });
    } else {
      reply(404, { error: "Not found" });
    }
  } catch (error) {
    reply(400, { error: (error as Error).message });
  }
});

// Only this computer can reach the lab.
server.listen(port, "127.0.0.1", () => {
  console.log(`Bot lab running on http://localhost:${port} with up to ${cores} threads. Press Ctrl+C to stop.`);
});
