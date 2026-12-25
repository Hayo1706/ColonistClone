import { rulesEnabled } from "../../../../shared/gameModes";
import type { MatchSettings } from "../../../../shared/match";

export function seafarersEnabled(settings: MatchSettings) {
  return rulesEnabled(settings, "seafarers");
}
