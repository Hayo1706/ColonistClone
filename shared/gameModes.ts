import { dryStreakThreshold, portPriorityEnabled, type MatchSettings } from "./match";

type OptionalRules = { label: string; enabled: (settings: MatchSettings) => boolean };

// Game modes change what is played: their own maps, pieces, or goal. Additions are smaller rules that go on top
// of any mode and work on all of its maps.
export type GameModeId = "seafarers";
export type AdditionId = "portPriority" | "dryStreak" | "cheats";
export type OptionalRulesId = GameModeId | AdditionId;

export const gameModes: Record<GameModeId, OptionalRules> = {
  seafarers: { label: "Seafarers", enabled: ({ expansionId }) => expansionId === "seafarers" },
};

export const additions: Record<AdditionId, OptionalRules> = {
  portPriority: { label: "Port Priority", enabled: portPriorityEnabled },
  dryStreak: { label: "Dry-Streak Bonus", enabled: (settings) => dryStreakThreshold(settings) > 0 },
  cheats: { label: "Cheat Mode", enabled: ({ cheatMode }) => cheatMode === true },
};

const optionalRules: Record<OptionalRulesId, OptionalRules> = { ...gameModes, ...additions };
const optionalRulesIds = Object.keys(optionalRules) as OptionalRulesId[];

type Incompatibility = { rules: readonly [OptionalRulesId, OptionalRulesId]; reason: string };

// Pairs that cannot share a match. A new game with one of these pairs is refused. Everything combines today.
export const incompatibleRules: readonly Incompatibility[] = [];

export function rulesEnabled(settings: MatchSettings, id: OptionalRulesId) {
  return optionalRules[id].enabled(settings);
}

// In a fixed order, modes first, so rules that change the same thing always apply in the same sequence.
export function activeRules(settings: MatchSettings) {
  return optionalRulesIds.filter((id) => rulesEnabled(settings, id));
}

export function rulesConflict(active: readonly OptionalRulesId[], pairs = incompatibleRules) {
  return pairs.find(({ rules }) => rules.every((id) => active.includes(id)));
}
