import { defaultBotDifficulty, type BotDifficulty } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";

// Milliseconds a bot waits before each kind of move in a published match, as [shortest, longest].
export type BotPace = {
  roll: readonly [number, number];
  // Discards, resource picks, trade replies, and other moves made outside the bot's own turn.
  reply: readonly [number, number];
  action: readonly [number, number];
};

// Everything that makes one bot play differently from another. Add a difficulty by adding a profile
// below and returning it from botProfileFor.
export type BotProfile = {
  // Plays a uniformly random legal move instead of planning. Handy for fuzzing the rules.
  random: boolean;
  // How far a random nudge can move a score, as a share of that score. 0 always plays the best move.
  noise: number;
  // Accepts other players' offers that help it.
  tradesWithPlayers: boolean;
  // Makes its own offer to the table at most once every this many rounds. 0 never offers.
  offersTrades: number;
  // Weighs the cheats on offer in Cheat Mode instead of picking one at random.
  draftsCheats: boolean;
  // Plays development cards at good moments instead of as soon as they are ready.
  timesDevelopmentCards: boolean;
  pace: BotPace;
};

const pace: BotPace = { roll: [450, 1000], reply: [500, 1300], action: [700, 1900] };

export const botProfiles: Record<BotDifficulty | "random", BotProfile> = {
  // Misjudges often, never offers trades, takes a random cheat, and plays cards as soon as it can.
  easy: {
    random: false,
    noise: 0.6,
    tradesWithPlayers: true,
    offersTrades: 0,
    draftsCheats: false,
    timesDevelopmentCards: false,
    pace,
  },
  normal: {
    random: false,
    noise: 0.25,
    tradesWithPlayers: true,
    offersTrades: 5,
    draftsCheats: true,
    timesDevelopmentCards: true,
    pace,
  },
  hard: {
    random: false,
    noise: 0.08,
    tradesWithPlayers: true,
    offersTrades: 3,
    draftsCheats: true,
    timesDevelopmentCards: true,
    pace,
  },
  // Plays any legal move. For testing the rules, not offered as a difficulty.
  random: {
    random: true,
    noise: 0,
    tradesWithPlayers: false,
    offersTrades: 0,
    draftsCheats: false,
    timesDevelopmentCards: false,
    pace,
  },
};

// A match started before bots had difficulties, or a bot added without one, plays the default.
export function botProfileFor(state: MatchState, playerId: string): BotProfile {
  return botProfiles[state.players.find(({ id }) => id === playerId)?.difficulty ?? defaultBotDifficulty];
}
