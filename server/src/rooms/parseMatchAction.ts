import type { MatchAction } from "../../../shared/match";
import { parseGameplayAction } from "../game/turn/parseGameplayAction";
import { parseLobbyAction } from "./lobby";
import { parseGameSetupChange, parseNewGameAction } from "./newGame";

export function parseMatchAction(command: { type: unknown }): MatchAction | undefined {
  switch (command.type) {
    case "newGame": return parseNewGameAction(command);
    case "updateGameSetup": return parseGameSetupChange(command);
    case "setReady":
    case "setSpectating": return parseLobbyAction(command);
    default: return parseGameplayAction(command);
  }
}
