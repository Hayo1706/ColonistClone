import { defaultExpansionId, expansions, mapForExpansion } from "../../../../shared/expansions";
import {
  awardPoints, defaultMatchSettings, dryStreakThreshold, matchConfig, matchSettingsBounds, portCityOneToOneEnabled, portPriorityEnabled, type MatchSettings,
} from "../../../../shared/match";
import { cheatException, cheats, type CheatId } from "../../../../shared/cheats";
import { mapName } from "./mapChoices";

export const minEnabledCheats = 3;

export function cheatRuleText(id: CheatId) {
  return [cheats[id].detail, cheatException(id)].filter(Boolean).join(" ");
}

export const gameSliders = [
  { name: "winningPoints", label: "Points to win", ...matchSettingsBounds.winningPoints, defaultValue: defaultMatchSettings.winningPoints, unit: "points", short: "pts" },
  { name: "turnSeconds", label: "Turn duration", ...matchSettingsBounds.turnSeconds, defaultValue: defaultMatchSettings.turnSeconds, unit: "seconds", short: "s" },
  { name: "maxCards", label: "Robber discard limit", min: matchSettingsBounds.maxCards.min, max: 50, defaultValue: defaultMatchSettings.maxCards, unit: "cards", short: "cards" },
] as const;

export const pieceSliders = [
  { name: "maxSettlements", label: "Settlements per player", ...matchSettingsBounds.maxSettlements, defaultValue: matchConfig.supply.settlement, unit: "settlements", short: "" },
  { name: "maxCities", label: "Cities per player", ...matchSettingsBounds.maxCities, defaultValue: matchConfig.supply.city, unit: "cities", short: "" },
  { name: "maxRoads", label: "Roads per player", ...matchSettingsBounds.maxRoads, defaultValue: matchConfig.supply.road, unit: "roads", short: "" },
] as const;

export const awardSliders = [
  { name: "longestRoadPoints", label: "Longest Road", ...matchSettingsBounds.longestRoadPoints, defaultValue: awardPoints, unit: "points", short: "pts" },
  { name: "largestArmyPoints", label: "Largest Army", ...matchSettingsBounds.largestArmyPoints, defaultValue: awardPoints, unit: "points", short: "pts" },
] as const;

export const extraSliders = [...pieceSliders, ...awardSliders] as const;

export const gameOptions = [
  { name: "balancedDice", label: "Balanced dice" },
  { name: "friendlyRobber", label: "Friendly Robber" },
] as const;

type SliderName = (typeof gameSliders)[number]["name"] | (typeof extraSliders)[number]["name"];

export function sliderValue(settings: MatchSettings, { name, defaultValue }: { name: SliderName; defaultValue: number }) {
  return settings[name] ?? defaultValue;
}

/** The values a preset fixes, with defaults filled in so stored and fresh settings compare equal. */
function presetValues(settings: MatchSettings) {
  const { expansionId = defaultExpansionId } = settings;
  return {
    expansionId,
    mapId: mapForExpansion(expansionId, settings.mapId),
    ...Object.fromEntries([...gameSliders, ...extraSliders].map((slider) => [slider.name, sliderValue(settings, slider)])) as Record<SliderName, number>,
    balancedDice: settings.balancedDice ?? false,
    friendlyRobber: settings.friendlyRobber ?? false,
    dryStreakRolls: dryStreakThreshold(settings),
    portPriority: portPriorityEnabled(settings),
    portCityOneToOne: portCityOneToOneEnabled(settings),
  };
}

const presetChoices = ([defaultExpansionId, "seafarers"] as const).flatMap((expansionId) =>
  expansions[expansionId].presets.map(({ label, settings }) => {
    const full: MatchSettings = {
      ...defaultMatchSettings,
      ...Object.fromEntries(extraSliders.map(({ name, defaultValue }) => [name, defaultValue])),
      ...settings,
      expansionId,
      mapId: mapForExpansion(expansionId, settings.mapId),
      dryStreakRolls: dryStreakThreshold(settings),
      portPriority: portPriorityEnabled(settings),
      portCityOneToOne: portCityOneToOneEnabled(settings),
    };
    return { id: `${expansionId}/${label}`, label, settings: full };
  }));

const baseline = presetValues(presetChoices[0].settings);

const presetDescriptions: Record<string, string> = {
  "Standard settings": "The familiar rules for any table.",
  "1v1 preset": "Tuned for two players, with fairer dice.",
  "Pieter mode": "Relaxed turns and steadier dice.",
  "Port Priority defaults": "Ports grant resources and better trades.",
  "Seafarers defaults": "Sail ships to new islands for bonus points.",
};

/** The most important differences from the standard rules, in order of impact. */
function keyChanges(settings: MatchSettings) {
  const values = presetValues(settings);
  const parts: string[] = [];
  if (values.expansionId !== baseline.expansionId) parts.push(expansions[values.expansionId].label);
  if (values.portPriority !== baseline.portPriority) parts.push("Port Priority");
  if (values.winningPoints !== baseline.winningPoints) parts.push(`${values.winningPoints} pts`);
  if (values.turnSeconds !== baseline.turnSeconds) parts.push(`${values.turnSeconds}s turns`);
  for (const slider of pieceSliders) {
    if (values[slider.name] !== baseline[slider.name]) parts.push(`${values[slider.name]} ${slider.unit}`);
  }
  for (const slider of awardSliders) {
    if (values[slider.name] !== baseline[slider.name]) parts.push(`${slider.label} ${values[slider.name]} pts`);
  }
  for (const option of gameOptions) {
    if (values[option.name] !== baseline[option.name]) parts.push(values[option.name] ? option.label : `No ${option.label}`);
  }
  if (values.mapId !== baseline.mapId) parts.push(mapName(values.mapId));
  if (values.maxCards !== baseline.maxCards) parts.push(`${values.maxCards}-card limit`);
  return (parts.length ? parts : [`${values.winningPoints} pts`, `${values.turnSeconds}s turns`]).slice(0, 2).join(" · ");
}

export const setupPresets = presetChoices.map((preset) => ({
  ...preset, description: presetDescriptions[preset.label], highlights: keyChanges(preset.settings),
}));

export function orderForPlayerCount<T>(choices: readonly T[], playerCount: number, forTwoPlayers: (choice: T) => boolean) {
  const direction = playerCount > 2 ? 1 : -1;
  return [...choices].sort((a, b) => direction * (Number(forTwoPlayers(a)) - Number(forTwoPlayers(b))));
}

export function matchingPresetId(settings: MatchSettings) {
  const values = JSON.stringify(presetValues(settings));
  return setupPresets.find((preset) => JSON.stringify(presetValues(preset.settings)) === values)?.id;
}

export function changedExtraSettings(settings: MatchSettings) {
  return extraSliders.filter((slider) => sliderValue(settings, slider) !== slider.defaultValue).length;
}
