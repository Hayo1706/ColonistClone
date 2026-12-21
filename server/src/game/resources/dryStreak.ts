import type { ResourcePayout } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";

export function createDryStreak(limitFor: (state: MatchState, playerId: string) => number) {
  function recordRoll(state: MatchState, payouts: ResourcePayout[]) {
    if (state.players.some(({ id }) => limitFor(state, id))) {
      state.dryRollRecipients = payouts.map(({ playerId }) => playerId);
    }
  }

  function receivedResources(state: MatchState, playerId: string) {
    if (!limitFor(state, playerId)) return;
    (state.dryStreaks ??= {})[playerId] = 0;
    const recipients = state.dryRollRecipients;
    if (recipients && !recipients.includes(playerId)) recipients.push(playerId);
  }

  // Settle once, after any gold choices have joined the production recipients.
  function settleRoll(state: MatchState) {
    const recipients = state.dryRollRecipients;
    if (!recipients) return;
    const claims: Record<string, number> = {};
    for (const { id } of state.players) {
      const limit = limitFor(state, id);
      if (!limit) continue;
      const streaks = state.dryStreaks ??= {};
      streaks[id] = recipients.includes(id) ? 0 : Math.min(limit, (streaks[id] ?? 0) + 1);
      if (streaks[id] === limit) claims[id] = 1;
    }
    state.dryRollRecipients = undefined;
    return { claims, source: "dryStreak" as const };
  }

  function countFor(state: MatchState, playerId: string) {
    return playerId && limitFor(state, playerId) ? state.dryStreaks?.[playerId] ?? 0 : undefined;
  }

  return { recordRoll, receivedResources, settleRoll, countFor };
}
