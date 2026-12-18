import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../../shared/expansions";
import { dryStreakThreshold, portCityOneToOneEnabled, validMatchSettings, type MatchPlayer, type MatchSettings } from "../../../../shared/match";
import { createDefaultGameLifecycle } from "../turn/defaultGameLifecycle";
import type { CardEffects } from "../cardEffects";
import type { MatchState } from "../turn/turns";
import { projectDefaultGameSnapshot } from "./defaultGameSnapshot";
import { resolvePortRules } from "../ports/portRules";

// Resolve stored settings as-is. Normalization is for new games and draft edits.
export function resolveDefaultGame(settings: MatchSettings) {
  const ports = resolvePortRules(settings);
  return {
    ports,
    lifecycle: createDefaultGameLifecycle(ports),
    snapshotForPlayers(state: MatchState, ready: boolean, serverNow: number,
      connectedPlayers: MatchPlayer[], effects?: CardEffects) {
      return projectDefaultGameSnapshot(state, ready, serverNow, connectedPlayers, ports, effects);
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
    maxCards, winningPoints, turnSeconds, mapId, dryStreakRolls: dryStreakThreshold(settings),
    ...(balancedDice !== undefined && { balancedDice }),
    ...(friendlyRobber !== undefined && { friendlyRobber }),
    ...(maxSettlements !== undefined && { maxSettlements }),
    ...(maxCities !== undefined && { maxCities }),
    ...(maxRoads !== undefined && { maxRoads }),
    ...(longestRoadPoints !== undefined && { longestRoadPoints }),
    ...(largestArmyPoints !== undefined && { largestArmyPoints }),
  };
}
