import type { MatchState } from "./turn/turns";

// Server-owned counters only. A key has no gameplay meaning until a rule selects it.
export type PlayerEffect = {
  playerId: string;
  key: string;
  remainingUses?: number;
  usesPerTurn?: number;
  usedThisTurn?: number;
  expiresAtTurn?: number; // Exclusive, in match turns.
};

// Road Building keeps its original save field and exclusive action phase.
export type EffectUse = "roadCrew" | Readonly<PlayerEffect>;

function findEffect(state: MatchState, playerId: string, key: string) {
  return state.playerEffects?.find(effect => effect.playerId === playerId && effect.key === key &&
    (effect.expiresAtTurn === undefined || state.turn < effect.expiresAtTurn) &&
    (effect.remainingUses === undefined || effect.remainingUses > 0) &&
    (effect.usesPerTurn === undefined || (effect.usedThisTurn ?? 0) < effect.usesPerTurn));
}

export function availableEffect(state: MatchState, playerId: string, key: string): Readonly<PlayerEffect> | undefined {
  return findEffect(state, playerId, key);
}

// Call only after validation and retry checks, before mutating the board or hand.
export function consumeEffect(state: MatchState, playerId: string, selected: EffectUse) {
  if (selected === "roadCrew") {
    if (state.players[state.activeSeat]?.id !== playerId || !state.roadBuildingRemaining) return false;
    state.roadBuildingRemaining -= 1;
    return true;
  }
  const effect = findEffect(state, playerId, selected.key);
  if (effect !== selected) return false;
  if (effect.remainingUses !== undefined) effect.remainingUses -= 1;
  if (effect.usesPerTurn !== undefined) effect.usedThisTurn = (effect.usedThisTurn ?? 0) + 1;
  return true;
}

export function advancePlayerEffects(state: MatchState) {
  if (!state.playerEffects) return;
  state.playerEffects = state.playerEffects.filter(effect =>
    effect.remainingUses !== 0 && (effect.expiresAtTurn === undefined || state.turn < effect.expiresAtTurn));
  for (const effect of state.playerEffects) delete effect.usedThisTurn;
  if (!state.playerEffects.length) delete state.playerEffects;
}
