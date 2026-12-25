// Plays one whole match between bots on a virtual clock, as fast as the rules run.
import { createRoomLobby, restartMatch } from "../src/rooms/newGame";
import { resolveDefaultGame } from "../src/game/modes/defaultGame";
import { playtestBotAction } from "../src/game/bots/playtestBots";
import { setLabWeights, type BotWeights } from "../src/game/bots/botWeights";
import { setLabRandomCheats } from "../src/game/bots/cheats";
import type { CheatId } from "../../shared/cheats";
import { teacherChoice, type TeacherConfig, type TeacherStats } from "./teacher";
import { applyMatchAction } from "../src/game/turn/applyMatchAction";
import { advanceExpiredDeadlines, nextDeadline } from "../src/game/turn/turns";
import type { BotDifficulty, MatchSettings } from "../../shared/match";

// A side with a teacher plays its own turns by looking ahead, as in teacher.ts.
export type Side = { difficulty: BotDifficulty; weights: Partial<BotWeights>; teacher?: TeacherConfig };
export type GameJob = {
  id: number;
  settings: MatchSettings;
  seats: number;
  // Seeds the board, dice, and decks. The two games of a pair share it.
  seed: number;
  // Which side sits in the even seats. A pair plays the same seed both ways round.
  swapped: boolean;
  sides: [Side, Side];
  // Every bot takes a random cheat, to see how often each cheat wins.
  randomCheats?: boolean;
};
export type GameResult = {
  id: number;
  // Index of the winning side, or null if the match hit the step limit.
  winner: 0 | 1 | null;
  // The winner's share of the seats its side held, so 3-seat games score fairly.
  seatShare: number;
  turns: number;
  decisions: number;
  ms: number;
  // The cheat each seat held, when the match used cheats.
  cheats?: { id: CheatId; won: boolean }[];
  teacher?: TeacherStats;
};

// The match takes its seed from crypto when it starts. The lab hands it a chosen one instead.
let nextSeed = 0;
const realRandomValues = crypto.getRandomValues.bind(crypto);
crypto.getRandomValues = ((array: Uint32Array) => {
  if (array instanceof Uint32Array && array.length === 1) {
    array[0] = nextSeed;
    return array;
  }
  return realRandomValues(array);
}) as typeof crypto.getRandomValues;

export function sideOfSeat(seat: number, swapped: boolean): 0 | 1 {
  return (seat % 2 === 0) !== swapped ? 0 : 1;
}

export function playGame(job: GameJob): GameResult {
  const started = performance.now();
  const { settings, seats, sides, swapped } = job;
  const players = Array.from({ length: seats }, (_, seat) => {
    const side = sideOfSeat(seat, swapped);
    return { id: `playtest-bot-${seat + 1}-${side}`, name: `Bot ${seat + 1}`, difficulty: sides[side].difficulty };
  });
  const sideOf = new Map(players.map(({ id }, seat) => [id, sideOfSeat(seat, swapped)]));
  setLabWeights((playerId) => sides[sideOf.get(playerId) ?? 0].weights);
  setLabRandomCheats(!!job.randomCheats);

  nextSeed = job.seed >>> 0;
  const state = restartMatch(createRoomLobby({ playtestBots: true }), settings, seats, players);
  if (!state) throw new Error(`Unknown map ${settings.mapId}`);
  delete state.awaitingNewGame;
  const { policy, lifecycle } = resolveDefaultGame(settings);
  let now = 1_000_000;
  let decisions = 0;
  lifecycle.connected(state, now, true);
  const teacher: TeacherStats = { decisions: 0, changed: 0, rollouts: 0, ms: 0 };
  for (let step = 0; step < 20_000 && !state.winnerId; step += 1) {
    let choice = playtestBotAction(policy, state, now);
    const config = choice && sides[sideOf.get(choice.playerId) ?? 0].teacher;
    if (choice && config && (choice.waitUntil ?? now) <= now) choice = teacherChoice(policy, state, now, choice, config, teacher);
    decisions += 1;
    if (choice && (choice.waitUntil ?? now) <= now) {
      if (!applyMatchAction(policy, state, choice.playerId, choice.action, now)) {
        // A refused move should not happen. Let the clock run so the match cannot loop.
        now += 1000;
        advanceExpiredDeadlines(policy, state, now, true);
      }
      now += 250;
      continue;
    }
    const deadline = nextDeadline(policy, state);
    if (deadline === null) break;
    now = Math.max(now, Math.min(deadline, choice?.waitUntil ?? Infinity));
    advanceExpiredDeadlines(policy, state, now, true);
    lifecycle.connected(state, now, true);
  }
  const winner = state.winnerId ? sideOf.get(state.winnerId) ?? null : null;
  const sideSeats = winner === null ? 1 : players.filter(({ id }) => sideOf.get(id) === winner).length;
  const cheats = state.cheats && players.flatMap(({ id }) => {
    const pick = state.cheats!.picks[id];
    return pick ? [{ id: pick.id, won: state.winnerId === id }] : [];
  });
  return {
    id: job.id, winner, cheats, teacher: teacher.decisions ? teacher : undefined, seatShare: seats / 2 / sideSeats, turns: state.turn, decisions, ms: performance.now() - started,
  };
}
