import { rulesForPlayer } from "./playerRules";
import type { MatchSettings } from "../../../shared/match";
import { resolvePortRules, type PortRules } from "./ports/portRules";
import { createDryStreak } from "./resources/dryStreak";
import { combineHooks, type MatchHooks } from "./matchHooks";
import { defaultRollSteps, type RollStep } from "./turn/rollSteps";
import { activeRules, type OptionalRulesId } from "../../../shared/gameModes";
import { cheatModeHooks } from "./cheatMode";

type DryStreak = ReturnType<typeof createDryStreak>;

export type MatchPolicy = {
  ports: PortRules;
  hooks: MatchHooks;
  rollSteps: readonly RollStep[];
  recordRoll: DryStreak["recordRoll"];
  settleRoll: DryStreak["settleRoll"];
  receivedResources: DryStreak["receivedResources"];
  dryStreakFor: DryStreak["countFor"];
};

// Optional rules that plug in through hooks. Port Priority is part of the port rules, the dry streak is
// resolved below, and Seafarers adds its own pieces, so those need none.
const ruleHooks: Partial<Record<OptionalRulesId, Partial<MatchHooks>>> = { cheats: cheatModeHooks };

// Rules selected once from the stored settings and passed through the lifecycle, features, and snapshot.
export function resolveMatchPolicy(settings: MatchSettings): MatchPolicy {
  const ports = resolvePortRules(settings);
  const dryStreak = createDryStreak((state, id) => rulesForPlayer(state, id).dryStreakRolls);
  const hooks = combineHooks(activeRules(settings).flatMap((id) => ruleHooks[id] ?? []));
  return {
    ports,
    hooks,
    rollSteps: hooks.rollSteps(defaultRollSteps),
    recordRoll: dryStreak.recordRoll,
    settleRoll: dryStreak.settleRoll,
    receivedResources: dryStreak.receivedResources,
    dryStreakFor: dryStreak.countFor,
  };
}
