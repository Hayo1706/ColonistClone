import type { MatchPolicy } from "../matchPolicy";
import { activity, mention, recordAcceptedAction, recordActivity } from "./activityLog";
import type { GameplayAction } from "./parseGameplayAction";
import { recordActionStatistics } from "../statistics";
import { applyBuild } from "../building";
import type { CardEffects } from "../cardEffects";
import { applyDevelopmentChoice, applyDevelopmentPlay, applyDevelopmentPurchase, chooseDevelopmentPurchase } from "../development";
import { applyResourceChoice } from "../resources/resourceChoice";
import { applyDiscard, applyRobberMove } from "../robber";
import { applyTradeAction } from "../trading";
import { applyShipMove } from "../seafarers/ships";
import { applyModeChoice } from "./modeChoices";
import { waitingForAnswer } from "./pendingSteps";
import { applyEndTurn, applyRoll, turnClockOpen, type MatchState } from "./turns";

export function applyMatchAction(
  policy: MatchPolicy, state: MatchState, ownerId: string, action: GameplayAction, now: number,
  revision = state.revision, ready = true,
): false | CardEffects {
  const previousAwards = { ...state.awardHolders };
  const effects = applyAction(policy, state, ownerId, action, now, revision, ready);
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
  policy: MatchPolicy, state: MatchState, ownerId: string, action: GameplayAction, now: number,
  revision: number, ready: boolean,
): false | CardEffects {
  if (state.winnerId) return false;
  const modeEffects = policy.hooks.applyAction(policy, state, ownerId, action, now, ready);
  if (modeEffects !== undefined) return modeEffects;
  // A mode's own action when the match does not use that mode.
  if (action.type === "chooseCheat") return false;
  if (policy.hooks.holdsPlay(state)) return false;
  if (action.type === "chooseDevelopmentPurchase") {
    return chooseDevelopmentPurchase(policy, state, ownerId, action.card, now, ready);
  }
  if (state.developmentPurchase) return false;
  if (action.type === "roll") return applyRoll(policy, state, ownerId, now, ready);
  if (action.type === "chooseResources") return applyResourceChoice(policy, state, ownerId, action, now, ready);
  if (action.type === "answerChoice") return applyModeChoice(policy, state, ownerId, action, now, ready);
  if (state.resourceChoicePhase || state.modeChoices?.length) return false;
  if (action.type === "bankTrade" || action.type === "offerTrade" || action.type === "replyTrade") {
    return applyTradeAction(policy, state, ownerId, action, now, revision, ready);
  }
  if (action.type === "discard") return applyDiscard(policy, state, ownerId, action, now);
  if (state.players[state.activeSeat]?.id !== ownerId) return false;
  if (action.type === "chooseDevelopment") return applyDevelopmentChoice(policy, state, ownerId, action, now, ready);
  if (action.type === "moveRobber" || action.type === "chooseRobberVictim") return applyRobberMove(policy, state, ownerId, action, now);
  if (waitingForAnswer(state) || (!state.setup && !turnClockOpen(state, now))) return false;
  if (state.roadBuildingRemaining && action.type !== "end" &&
      (action.type !== "build" || (action.kind !== "road" && action.kind !== "ship"))) return false;

  switch (action.type) {
    case "playDevelopment": return applyDevelopmentPlay(policy, state, ownerId, action, now);
    case "buyDevelopment": return applyDevelopmentPurchase(policy, state, ownerId, action, now);
    case "end": return applyEndTurn(state, now);
    case "build": return applyBuild(policy, state, ownerId, action, now);
    case "moveShip": return applyShipMove(policy, state, ownerId, action, now);
  }
}
