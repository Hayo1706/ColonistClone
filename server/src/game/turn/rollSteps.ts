import type { MatchPolicy } from "../matchPolicy";
import { goldRollClaims } from "../resources/gold";
import { distributeResources } from "../resources/production";
import { beginResourceChoice } from "../resources/resourceChoice";
import { beginRobberPhase, robberTargets } from "../robber";
import { recordProduction } from "./activityLog";
import { waitingForAnswer } from "./pendingSteps";
import type { MatchState } from "./turns";

// One part of resolving a roll. The ids of the steps still to run are saved with the match, so a step may
// wait for a player and the rest go on afterwards.
export type RollStep = { id: string; run: (policy: MatchPolicy, state: MatchState, now: number) => void };

// A mode adds its own steps around these through the rollSteps hook.
export const defaultRollSteps: readonly RollStep[] = [
  {
    id: "production",
    run(policy, state, now) {
      const { roll } = state;
      if (!roll) return;
      if (roll.total === 7) {
        state.robberPhase = beginRobberPhase(state, now);
        return;
      }
      roll.payouts = distributeResources(state, roll.total);
      recordProduction(state, roll.payouts);
      policy.recordRoll(state, roll.payouts);
      beginResourceChoice(state, { claims: goldRollClaims(state, roll.total) }, now);
    },
  },
  // Runs after any gold choices, which count as receiving resources.
  { id: "dryStreak", run: (policy, state, now) => beginResourceChoice(state, policy.settleRoll(state), now) },
];

// The robber has nowhere to go, so the turn carries on without it.
function skipBlockedRobber(state: MatchState) {
  const phase = state.robberPhase;
  if (phase && phase.discardDeadline === null && !phase.victims && robberTargets(state).length === 0) state.robberPhase = null;
}

// Runs the roll's remaining steps in order until one of them has to wait for a player.
export function runRollSteps(policy: MatchPolicy, state: MatchState, now: number) {
  for (;;) {
    skipBlockedRobber(state);
    if (!state.rollSteps?.length || waitingForAnswer(state) || state.winnerId) break;
    const [id, ...rest] = state.rollSteps;
    state.rollSteps = rest;
    policy.rollSteps.find((step) => step.id === id)?.run(policy, state, now);
  }
  if (!state.rollSteps?.length) delete state.rollSteps;
}
