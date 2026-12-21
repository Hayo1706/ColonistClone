import { defaultMatchSettings, duelMatchSettings, pieterMatchSettings, type MatchSettings } from "./match";

export type ExpansionId = "standard" | "port-priority" | "seafarers";
type GameSetting = Exclude<keyof MatchSettings, "mapId" | "expansionId" | "dryStreakBonus" | "portCityOneToOne" |
  "maxSettlements" | "maxCities" | "maxRoads" | "longestRoadPoints" | "largestArmyPoints">;

type Expansion = {
  label: string;
  mapIds: readonly string[];
  settings: readonly GameSetting[];
  presets: readonly { label: string; settings: MatchSettings }[];
};

export const defaultExpansionId: ExpansionId = "standard";

const standardMaps = ["classic", "gilded-wilds", "moon-lagoon", "riverfork", "timber-lake", "twin-peaks", "little-cove", "corner-fields"];
// Seafarers maps list the bonus points of every island in their JSON.
const seafarersMaps = ["mainland-isles", "five-isles", "sunset-isles", "twin-peaks"];
const standardSettings: readonly GameSetting[] = [
  "maxCards", "winningPoints", "turnSeconds", "dryStreakRolls", "balancedDice", "friendlyRobber",
];

export const expansions: Record<ExpansionId, Expansion> = {
  standard: {
    label: "Standard",
    mapIds: standardMaps,
    settings: standardSettings,
    presets: [
      { label: "Standard settings", settings: { ...defaultMatchSettings, mapId: "classic" } },
      { label: "1v1 preset", settings: { ...duelMatchSettings, mapId: "classic" } },
      { label: "Pieter mode", settings: { ...pieterMatchSettings, mapId: "classic" } },
    ],
  },
  "port-priority": {
    label: "Port Priority",
    mapIds: standardMaps.filter((id) => id !== "timber-lake"),
    settings: standardSettings,
    presets: [{ label: "Port Priority defaults", settings: { ...defaultMatchSettings, mapId: "twin-peaks" } }],
  },
  seafarers: {
    label: "Seafarers",
    mapIds: seafarersMaps,
    settings: standardSettings,
    presets: [{ label: "Seafarers defaults", settings: { ...defaultMatchSettings, mapId: seafarersMaps[0], winningPoints: 13 } }],
  },
};

export function validExpansionId(id: unknown): id is ExpansionId {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(expansions, id);
}

export function mapForExpansion(expansionId: ExpansionId, selected?: string) {
  const { mapIds } = expansions[expansionId];
  return selected && mapIds.includes(selected) ? selected : mapIds[0];
}
