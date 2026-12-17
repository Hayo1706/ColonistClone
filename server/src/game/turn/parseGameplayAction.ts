import type { MatchAction } from "../../../../shared/match";
import { parseTurnAction } from "./turns";
import { parseDevelopmentAction } from "../development";
import { parseBuildAction } from "../building";
import { parseTradeAction } from "../trading";
import { parseResourceChoiceAction } from "../resources/resourceChoice";
import { parseRobberAction } from "../robber";

export type GameplayAction = Exclude<MatchAction, { type: "newGame" | "updateGameSetup" }>;

export function parseGameplayAction(command: { type: unknown }): MatchAction | undefined {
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
  }
}
