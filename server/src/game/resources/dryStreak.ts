import { dryStreakThreshold } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";

export function resetDryStreak(state: MatchState, playerId: string) {
  if (!dryStreakThreshold(state.settings)) return;
  (state.dryStreaks ??= {})[playerId] = 0;
  if (state.dryRollRecipients && !state.dryRollRecipients.includes(playerId)) state.dryRollRecipients.push(playerId);
}

export function settleDryRoll(state: MatchState) {
  const recipients = state.dryRollRecipients;
  const claims: Record<string, number> = {};
  const limit = dryStreakThreshold(state.settings);
  if (!recipients || !limit) return claims;
  state.dryRollRecipients = undefined;
  const streaks = state.dryStreaks ??= {};
  for (const { id } of state.players) {
    if (recipients.includes(id)) {
      streaks[id] = 0;
      continue;
    }
    streaks[id] = Math.min(limit, (streaks[id] ?? 0) + 1);
    if (streaks[id] === limit) claims[id] = 1;
  }
  return claims;
}
