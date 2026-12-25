import { isCheatId } from "../../../../shared/cheats";
import { developmentCards, type DevelopmentCard } from "../../../../shared/match";
import type { MatchAction } from "../../../../shared/match";
import { parseTurnAction } from "./turns";
import { parseDevelopmentAction } from "../development";
import { parseBuildAction } from "../building";
import { parseTradeAction } from "../trading";
import { parseResourceChoiceAction } from "../resources/resourceChoice";
import { parseRobberAction } from "../robber";
import { parseModeChoiceAction } from "./modeChoices";
import { parseShipAction } from "../seafarers/ships";

export type GameplayAction = Exclude<MatchAction, { type: "newGame" | "updateGameSetup" | "setReady" | "setSpectating" }>;

export function parseGameplayAction(command: { type: unknown }): MatchAction | undefined {
  switch (command.type) {
    case "chooseCheat":
      if ("cheat" in command && isCheatId(command.cheat)) return { type: "chooseCheat", cheat: command.cheat };
      return;
    case "chooseDevelopmentPurchase":
      if ("card" in command && typeof command.card === "string" && Object.hasOwn(developmentCards, command.card))
        return { type: "chooseDevelopmentPurchase", card: command.card as DevelopmentCard };
      return;
    case "end":
    case "roll": return parseTurnAction(command);
    case "build": return parseBuildAction(command);
    case "moveShip": return parseShipAction(command);
    case "answerChoice": return parseModeChoiceAction(command);
    case "buyDevelopment":
    case "playDevelopment":
    case "chooseDevelopment": return parseDevelopmentAction(command);
    case "bankTrade":
    case "offerTrade":
    case "replyTrade": return parseTradeAction(command);
    case "discard":
    case "moveRobber":
    case "chooseRobberVictim": return parseRobberAction(command);
    case "chooseResources": return parseResourceChoiceAction(command);
  }
}
