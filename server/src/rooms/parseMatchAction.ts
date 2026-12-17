import type { MatchAction } from "../../../shared/match";
import { parseGameplayAction } from "../game/turn/parseGameplayAction";
import { parseGameSetupChange, parseNewGameAction } from "./newGame";

export function parseMatchAction(command: { type: unknown }): MatchAction | undefined {
  switch (command.type) {
    case "newGame": return parseNewGameAction(command);
    case "updateGameSetup": return parseGameSetupChange(command);
    default: return parseGameplayAction(command);
  }
}
