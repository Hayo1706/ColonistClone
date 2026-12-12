import type { CardEffects } from "../cardEffects";
import { resourceTypes, samePosition } from "../../../../shared/board";
import { tileVertices } from "../../../../shared/boardGraph";
import { canCoverResources, resourceCount, type MatchAction, type ResourceCounts, type ResourceChoiceSource } from "../../../../shared/match";
import { resourceBank, validResourceCounts } from "./resourceBank";
import { pauseTurn, startOrResumeTurn, type MatchState } from "../turn/turns";
import { resetDryStreak } from "./dryStreak";

export type GoldPhase = { id: number; deadline: number; claims: Record<string, number>; source?: ResourceChoiceSource };

export function goldRollClaims(state: MatchState, total: number) {
  const claims: GoldPhase["claims"] = {};
  const buildings = new Map(state.buildings.map((building) => [building.vertex, building]));
  for (const tile of state.board.tiles) {
    if (tile.terrain !== "gold" || tile.fogged || tile.productionNumber !== total || samePosition(tile, state.robber)) continue;
    for (const { id } of tileVertices(tile)) {
      const building = buildings.get(id);
      if (building) claims[building.ownerId] = (claims[building.ownerId] ?? 0) + (building.kind === "city" ? 2 : 1);
    }
  }
  return claims;
}

export function beginGoldChoice(state: MatchState, claims: GoldPhase["claims"], now: number, source?: GoldPhase["source"]) {
  if (!Object.keys(claims).length || !resourceCount(resourceBank(state))) return;
  pauseTurn(state, now);
  state.goldPhase = { id: state.revision, deadline: now + Math.max(10_000, state.settings.turnSeconds * 500), claims, source };
}

export function goldChoiceFor(state: MatchState, playerId: string, bank: ResourceCounts) {
  const phase = state.goldPhase;
  if (!phase) return;
  return {
    id: phase.id,
    source: phase.source,
    deadline: phase.deadline,
    required: Math.min(phase.claims[playerId] ?? 0, resourceCount(bank)),
    playerIds: Object.keys(phase.claims),
  };
}

function grantGold(state: MatchState, playerId: string, cards: ResourceCounts) {
  resetDryStreak(state, playerId);
  const hand = state.hands[playerId].resources;
  for (const resource of resourceTypes) {
    const count = cards[resource] ?? 0;
    if (count) hand[resource] = (hand[resource] ?? 0) + count;
  }
}

export function chooseGold(state: MatchState, playerId: string, id: number, cards: ResourceCounts, now: number) {
  const bank = resourceBank(state);
  const choice = goldChoiceFor(state, playerId, bank);
  if (!choice || choice.id !== id || now >= choice.deadline || !choice.required ||
      !validResourceCounts(cards) || resourceCount(cards) !== choice.required || !canCoverResources(bank, cards)) return false;
  grantGold(state, playerId, cards);
  const phase = state.goldPhase!;
  delete phase.claims[playerId];
  if (Object.keys(phase.claims).length === 0 || resourceCount(bank) === choice.required) state.goldPhase = undefined;
  state.revision += 1;
  return true;
}

export function expireGoldChoice(state: MatchState, now: number) {
  const phase = state.goldPhase;
  if (!phase || now < phase.deadline) return;
  const bank = resourceBank(state);
  const payouts: Record<string, ResourceCounts> = {};
  for (const [playerId, required] of Object.entries(phase.claims)) {
    const cards: ResourceCounts = {};
    for (let i = 0; i < required; i += 1) {
      const available = resourceTypes.filter((resource) => bank[resource] > 0);
      if (!available.length) break;
      const resource = available[Math.floor(Math.random() * available.length)];
      cards[resource] = (cards[resource] ?? 0) + 1;
      bank[resource] -= 1;
    }
    if (resourceCount(cards)) {
      grantGold(state, playerId, cards);
      payouts[playerId] = cards;
    }
  }
  state.goldPhase = undefined;
  state.revision += 1;
  return payouts;
}

export function applyGoldChoice(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "chooseGold" }>, now: number, ready: boolean): false | CardEffects {
  if (!chooseGold(state, ownerId, action.id, action.cards, now)) return false;
  if (ready) startOrResumeTurn(state, now);
  return { goldPayouts: { [ownerId]: action.cards } };
}

export function parseGoldAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "chooseGold" && "id" in command && typeof command.id === "number" &&
      Number.isSafeInteger(command.id) && "cards" in command && validResourceCounts(command.cards)) {
    return { type: "chooseGold", id: command.id, cards: command.cards };
  }
}
