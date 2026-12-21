import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../../shared/expansions";
import { dryStreakThreshold, portCityOneToOneEnabled, validMatchSettings, type MatchPlayer, type MatchSettings } from "../../../../shared/match";
import { createDefaultGameLifecycle } from "../turn/defaultGameLifecycle";
import type { CardEffects } from "../cardEffects";
import type { MatchState } from "../turn/turns";
import { projectDefaultGameSnapshot } from "./defaultGameSnapshot";
import { resolveMatchPolicy } from "../matchPolicy";

// Resolve stored settings as-is. Normalization is for new games and draft edits.
export function resolveDefaultGame(settings: MatchSettings) {
  const policy = resolveMatchPolicy(settings);
  return {
    policy,
    lifecycle: createDefaultGameLifecycle(policy),
    snapshotForPlayers(state: MatchState, ready: boolean, serverNow: number,
      connectedPlayers: MatchPlayer[], effects?: CardEffects) {
      return projectDefaultGameSnapshot(state, ready, serverNow, connectedPlayers, policy, effects);
    },
  };
}

export function normalizeDefaultGameSettings(settings: unknown): MatchSettings | undefined {
  if (!validMatchSettings(settings)) return;
  const expansionId = settings.expansionId === undefined ? defaultExpansionId : settings.expansionId;
  if (!validExpansionId(expansionId)) return;
  if (settings.mapId !== undefined && !expansions[expansionId].mapIds.includes(settings.mapId)) return;
  const mapId = mapForExpansion(expansionId, settings.mapId);
  const { maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber, maxSettlements, maxCities, maxRoads, longestRoadPoints, largestArmyPoints } = settings;
  return {
    expansionId, ...(expansionId === "port-priority" && { portCityOneToOne: portCityOneToOneEnabled(settings) }),
    maxCards, winningPoints, turnSeconds, mapId,
    ...(settings.cheatMode !== undefined && { cheatMode: settings.cheatMode }),
    ...(settings.enabledCheats !== undefined && { enabledCheats: settings.enabledCheats }),
    ...(settings.separateCheatOffers !== undefined && { separateCheatOffers: settings.separateCheatOffers }),
    dryStreakRolls: dryStreakThreshold(settings),
    ...(balancedDice !== undefined && { balancedDice }),
    ...(friendlyRobber !== undefined && { friendlyRobber }),
    ...(maxSettlements !== undefined && { maxSettlements }),
    ...(maxCities !== undefined && { maxCities }),
    ...(maxRoads !== undefined && { maxRoads }),
    ...(longestRoadPoints !== undefined && { longestRoadPoints }),
    ...(largestArmyPoints !== undefined && { largestArmyPoints }),
  };
}
