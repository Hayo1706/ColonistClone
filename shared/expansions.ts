import { defaultMatchSettings, duelMatchSettings, pieterMatchSettings, type MatchSettings } from "./match";

export type ExpansionId = "standard" | "port-priority";
type GameSetting = Exclude<keyof MatchSettings, "mapId" | "expansionId" | "dryStreakBonus" | "portCityOneToOne">;

type Expansion = {
  label: string;
  mapIds: readonly string[];
  settings: readonly GameSetting[];
  presets: readonly { label: string; settings: MatchSettings }[];
};

export const defaultExpansionId: ExpansionId = "standard";

const standardMaps = ["classic", "gilded-wilds", "moon-lagoon", "riverfork", "timber-lake", "twin-peaks"];
const standardSettings: readonly GameSetting[] = [
  "maxCards", "winningPoints", "turnSeconds", "dryStreakRolls", "balancedDice", "friendlyRobber",
];

export const expansions: Record<ExpansionId, Expansion> = {
  standard: {
    label: "Standard",
    mapIds: standardMaps,
    settings: standardSettings,
    presets: [
      { label: "Standard settings", settings: defaultMatchSettings },
      { label: "1v1 preset", settings: duelMatchSettings },
      { label: "Pieter mode", settings: pieterMatchSettings },
    ],
  },
  "port-priority": {
    label: "Port Priority",
    mapIds: standardMaps,
    settings: standardSettings,
    presets: [{ label: "Port Priority defaults", settings: defaultMatchSettings }],
  },
};

export function validExpansionId(id: unknown): id is ExpansionId {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(expansions, id);
}

export function mapForExpansion(expansionId: ExpansionId, selected?: string) {
  const { mapIds } = expansions[expansionId];
  return selected && mapIds.includes(selected) ? selected : mapIds[0];
}
