import type { MatchState } from "./turns";

// Whether the match waits for someone to answer before normal play goes on. Every rule that needs an open
// turn asks this, so a new kind of choice only has to be added here.
export function waitingForAnswer(state: MatchState) {
  return !!state.robberPhase || !!state.developmentChoice || !!state.developmentPurchase ||
    !!state.resourceChoicePhase || !!state.modeChoices?.length;
}

// A finished match has nothing left to answer.
export function clearPendingSteps(state: MatchState) {
  state.robberPhase = null;
  state.developmentChoice = null;
  delete state.developmentChoiceDeadline;
  state.resourceChoicePhase = undefined;
  state.roadBuildingRemaining = undefined;
  delete state.modeChoices;
  delete state.rollSteps;
}
