import { rulesForPlayer } from "./playerRules";
import type { MatchSettings } from "../../../shared/match";
import { resolvePortRules, type PortRules } from "./ports/portRules";
import { createDryStreak } from "./resources/dryStreak";
import { defaultMatchHooks, type MatchHooks } from "./matchHooks";
import { cheatModeHooks } from "./cheatMode";

type DryStreak = ReturnType<typeof createDryStreak>;

export type MatchPolicy = {
  ports: PortRules;
  hooks: MatchHooks;
  recordRoll: DryStreak["recordRoll"];
  settleRoll: DryStreak["settleRoll"];
  receivedResources: DryStreak["receivedResources"];
  dryStreakFor: DryStreak["countFor"];
};

// Rules selected once from the stored settings and passed through the lifecycle, features, and snapshot.
export function resolveMatchPolicy(settings: MatchSettings): MatchPolicy {
  const ports = resolvePortRules(settings);
  const dryStreak = createDryStreak((state, id) => rulesForPlayer(state, id).dryStreakRolls);
  return {
    ports,
    hooks: settings.cheatMode ? cheatModeHooks : defaultMatchHooks,
    recordRoll: dryStreak.recordRoll,
    settleRoll: dryStreak.settleRoll,
    receivedResources: dryStreak.receivedResources,
    dryStreakFor: dryStreak.countFor,
  };
}
