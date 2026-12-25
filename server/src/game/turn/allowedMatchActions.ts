import type { MatchActionAvailability, MatchSnapshot } from "../../../../shared/match";
import type { MatchPolicy } from "../matchPolicy";
import type { buildOptions } from "../building";
import { canOpenTradeOffer, tradingOpen } from "../trading";
import { canRoll, turnClockOpen, type MatchState } from "./turns";

type Choices = Pick<MatchSnapshot, "robberStep" | "developmentStep" | "developmentAvailability" | "resourceChoice" | "modeChoice" | "shipMoves"> & {
  build: ReturnType<typeof buildOptions>;
};

export function allowedMatchActions(
  policy: MatchPolicy, state: MatchState, playerId: string, ready: boolean, now: number,
  { build, robberStep, developmentStep, developmentAvailability, resourceChoice, modeChoice, shipMoves }: Choices,
): MatchActionAvailability {
  const actions: MatchActionAvailability = { newGame: true, updateGameSetup: true };
  if (state.awaitingNewGame || state.winnerId) return actions;
  if (policy.hooks.holdsPlay(state)) return { ...actions, ...policy.hooks.heldActions(state, playerId) };
  if (state.developmentPurchase) {
    if (state.developmentPurchase.playerId === playerId) actions.chooseDevelopmentPurchase = true;
    return actions;
  }
  if (resourceChoice?.required) actions.chooseResources = true;
  if (modeChoice?.playerIds.includes(playerId)) actions.answerChoice = true;
  // Its deadline keeps running while another player is offline.
  if (developmentStep?.type === "choose") actions.chooseDevelopment = true;
  if (!ready) return actions;
  if (robberStep?.type === "discard" && robberStep.required > 0) actions.discard = true;

  const active = state.players[state.activeSeat]?.id === playerId;
  const clockOpen = turnClockOpen(state, now);
  if (active && tradingOpen(state, now)) {
    actions.bankTrade = true;
    if (canOpenTradeOffer(state, playerId)) actions.offerTrade = true;
  }
  if (!active) return actions;
  if (canRoll(state, playerId, now, ready)) actions.roll = true;
  if (state.deadline !== null && now < state.deadline) {
    if (robberStep?.type === "move") actions.moveRobber = true;
    if (robberStep?.type === "victim") actions.chooseRobberVictim = true;
  }
  if (state.resourceChoicePhase || state.modeChoices?.length || state.robberPhase || state.rollDeadline !== undefined) return actions;
  if (state.developmentChoice || (!state.setup && !clockOpen)) return actions;

  if (Object.values(build.options).some((targets) => targets.length > 0)) actions.build = true;
  if (Object.keys(shipMoves ?? {}).length) actions.moveShip = true;
  if (!state.setup) actions.end = true;
  if (build.canBuyDevelopment) actions.buyDevelopment = true;
  if (Object.values(developmentAvailability ?? {}).includes("ready")) actions.playDevelopment = true;
  return actions;
}
