import type { MatchAction } from "../../../shared/match";
import { parseTurnAction } from "../game/turn/turns";
import { parseDevelopmentAction } from "../game/development";
import { parseGameSetupChange, parseNewGameAction } from "./newGame";
import { parseBuildAction } from "../game/building";
import { parseTradeAction } from "../game/trading";
import { parseResourceChoiceAction } from "../game/resources/resourceChoice";
import { parseRobberAction } from "../game/robber";

export function parseMatchAction(command: { type: unknown }): MatchAction | undefined {
  switch (command.type) {
    case "end":
    case "roll": return parseTurnAction(command);
    case "build": return parseBuildAction(command);
    case "buyDevelopment":
    case "playDevelopment":
    case "chooseDevelopment": return parseDevelopmentAction(command);
    case "bankTrade":
    case "offerTrade":
    case "replyTrade": return parseTradeAction(command);
    case "discard":
    case "moveRobber":
    case "chooseRobberVictim": return parseRobberAction(command);
    case "chooseGold":
    case "chooseResources": return parseResourceChoiceAction(command);
    case "newGame": return parseNewGameAction(command);
    case "updateGameSetup": return parseGameSetupChange(command);
  }
}
