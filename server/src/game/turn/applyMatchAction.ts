import type { PortRules } from "../ports/portRules";
import { activity, mention, recordAcceptedAction, recordActivity } from "./activityLog";
import type { MatchAction } from "../../../../shared/match";
import { recordActionStatistics } from "../statistics";
import { applyBuild } from "../building";
import type { CardEffects } from "../cardEffects";
import { applyDevelopmentChoice, applyDevelopmentPlay, applyDevelopmentPurchase } from "../development";
import { applyResourceChoice } from "../resources/resourceChoice";
import { applyDiscard, applyRobberMove } from "../robber";
import { applyTradeAction } from "../trading";
import { applyEndTurn, applyRoll, turnClockOpen, type MatchState } from "./turns";

type GameplayAction = Exclude<MatchAction, { type: "newGame" | "updateGameSetup" }>;

export function applyMatchAction(
  ports: PortRules, state: MatchState, ownerId: string, action: GameplayAction, now: number,
  revision = state.revision, ready = true,
): false | CardEffects {
  const previousAwards = { ...state.awardHolders };
  const effects = applyAction(ports, state, ownerId, action, now, revision, ready);
  if (!effects) return effects;
  recordActionStatistics(state, effects);
  recordAcceptedAction(state, ownerId, action, effects);
  for (const [award, label] of [["longestRoad", "Longest Road"], ["largestArmy", "Largest Army"]] as const) {
    const holder = state.awardHolders[award];
    if (holder === previousAwards[award]) continue;
    if (holder) activity(state)`${mention(holder)} claimed ${label}.`;
    else recordActivity(state, `${label} is now unclaimed.`);
  }
  if (state.winnerId) activity(state)`${mention(state.winnerId)} won the game.`;
  return effects;
}

function applyAction(
  ports: PortRules, state: MatchState, ownerId: string, action: GameplayAction, now: number,
  revision: number, ready: boolean,
): false | CardEffects {
  if (state.winnerId) return false;
  if (action.type === "roll") return applyRoll(state, ownerId, now, ready);
  if (action.type === "chooseResources") return applyResourceChoice(state, ownerId, action, now, ready);
  if (state.resourceChoicePhase) return false;
  if (action.type === "bankTrade" || action.type === "offerTrade" || action.type === "replyTrade") {
    return applyTradeAction(ports, state, ownerId, action, now, revision, ready);
  }
  if (action.type === "discard") return applyDiscard(state, ownerId, action, now);
  if (state.players[state.activeSeat]?.id !== ownerId) return false;
  if (action.type === "chooseDevelopment") return applyDevelopmentChoice(state, ownerId, action, now);
  if (action.type === "moveRobber" || action.type === "chooseRobberVictim") return applyRobberMove(state, ownerId, action, now);
  if (state.robberPhase || state.developmentChoice || (!state.setup && !turnClockOpen(state, now))) return false;
  if (state.roadBuildingRemaining && action.type !== "end" && (action.type !== "build" || action.kind !== "road")) return false;

  switch (action.type) {
    case "playDevelopment": return applyDevelopmentPlay(state, ownerId, action, now);
    case "buyDevelopment": return applyDevelopmentPurchase(state, ownerId, action, now);
    case "end": return applyEndTurn(state, now);
    case "build": return applyBuild(ports, state, ownerId, action, now);
  }
}
