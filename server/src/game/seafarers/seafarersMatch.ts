import type { MatchSettings } from "../../../../shared/match";

export function seafarersEnabled(settings: MatchSettings) {
  return settings.expansionId === "seafarers";
}
