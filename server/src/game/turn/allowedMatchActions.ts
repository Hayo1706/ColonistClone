import type { MatchActionAvailability, MatchSnapshot } from "../../../../shared/match";
import type { buildOptions } from "../building";
import { tradingOpen } from "../trading";
import { canRoll, turnClockOpen, type MatchState } from "./turns";

type Choices = Pick<MatchSnapshot, "robberStep" | "developmentStep" | "developmentAvailability" | "goldChoice"> & {
  build: ReturnType<typeof buildOptions>;
};

export function allowedMatchActions(
  state: MatchState, playerId: string, ready: boolean, now: number,
  { build, robberStep, developmentStep, developmentAvailability, goldChoice }: Choices,
): MatchActionAvailability {
  const actions: MatchActionAvailability = { newGame: true };
  if (state.awaitingNewGame || state.winnerId) return actions;
  if (goldChoice?.required) actions.chooseGold = true;
  if (!ready) return actions;
  if (robberStep?.type === "discard" && robberStep.required > 0) actions.discard = true;

  const active = state.players[state.activeSeat]?.id === playerId;
  const clockOpen = turnClockOpen(state, now);
  if (active && tradingOpen(state, now)) {
    actions.bankTrade = true;
    actions.offerTrade = true;
  }
  if (!active) return actions;
  if (canRoll(state, playerId, now, ready)) actions.roll = true;
  if (state.deadline !== null && now < state.deadline) {
    if (robberStep?.type === "move") actions.moveRobber = true;
    if (robberStep?.type === "victim") actions.chooseRobberVictim = true;
  }
  if (state.goldPhase || state.robberPhase || state.rollDeadline !== undefined) return actions;
  if (developmentStep?.type === "choose") actions.chooseDevelopment = true;
  if (state.developmentChoice || (!state.setup && !clockOpen)) return actions;

  if (Object.values(build.options).some((targets) => targets.length > 0)) actions.build = true;
  if (!state.setup) actions.end = true;
  if (build.canBuyDevelopment) actions.buyDevelopment = true;
  if (Object.values(developmentAvailability ?? {}).includes("ready")) actions.playDevelopment = true;
  return actions;
}
