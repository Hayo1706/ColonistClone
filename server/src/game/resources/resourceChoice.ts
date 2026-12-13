import type { CardEffects } from "../cardEffects";
import { resourceTypes } from "../../../../shared/board";
import { resourceCount, validResourceCounts, type MatchAction, type ResourceCounts, type ResourceChoiceSource } from "../../../../shared/match";
import { validResourceSelection } from "../../../../shared/resourceSelection";
import { resourceBank } from "./resourceBank";
import { pauseTurn, startOrResumeTurn, type MatchState } from "../turn/turns";
import { resetDryStreak } from "./dryStreak";
import { activity, mention } from "../turn/activityLog";

export type ResourceChoicePhase = { id: number; deadline: number; claims: Record<string, number>; source?: ResourceChoiceSource };

export function beginResourceChoice(state: MatchState, claims: ResourceChoicePhase["claims"], now: number, source?: ResourceChoicePhase["source"]) {
  if (!Object.keys(claims).length || !resourceCount(resourceBank(state))) return;
  pauseTurn(state, now);
  state.resourceChoicePhase = { id: state.revision, deadline: now + Math.max(10_000, state.settings.turnSeconds * 500), claims, source };
  if (source === "dryStreak") {
    for (const id of Object.keys(claims)) activity(state)`${mention(id)} triggered the dry-streak bonus.`;
  }
}

export function resourceChoiceFor(state: MatchState, playerId: string, bank: ResourceCounts) {
  const phase = state.resourceChoicePhase;
  if (!phase) return;
  return {
    id: phase.id,
    source: phase.source,
    deadline: phase.deadline,
    required: Math.min(phase.claims[playerId] ?? 0, resourceCount(bank)),
    playerIds: Object.keys(phase.claims),
  };
}

function grantResources(state: MatchState, playerId: string, cards: ResourceCounts) {
  resetDryStreak(state, playerId);
  const hand = state.hands[playerId].resources;
  for (const resource of resourceTypes) {
    const count = cards[resource] ?? 0;
    if (count) hand[resource] = (hand[resource] ?? 0) + count;
  }
}

function chooseResources(state: MatchState, playerId: string, id: number, cards: ResourceCounts, now: number) {
  const bank = resourceBank(state);
  const choice = resourceChoiceFor(state, playerId, bank);
  if (!choice || choice.id !== id || now >= choice.deadline || !choice.required ||
      !validResourceSelection(cards, choice.required, bank)) return false;
  grantResources(state, playerId, cards);
  const phase = state.resourceChoicePhase!;
  delete phase.claims[playerId];
  if (Object.keys(phase.claims).length === 0 || resourceCount(bank) === choice.required) state.resourceChoicePhase = undefined;
  state.revision += 1;
  return true;
}

export function expireResourceChoice(state: MatchState, now: number) {
  const phase = state.resourceChoicePhase;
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
      grantResources(state, playerId, cards);
      payouts[playerId] = cards;
    }
  }
  state.resourceChoicePhase = undefined;
  state.revision += 1;
  return payouts;
}

export function applyResourceChoice(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "chooseResources" }>, now: number, ready: boolean): false | CardEffects {
  if (!chooseResources(state, ownerId, action.id, action.cards, now)) return false;
  if (ready) startOrResumeTurn(state, now);
  return { resourceChoicePayouts: { [ownerId]: action.cards } };
}

export function parseResourceChoiceAction(command: { type: unknown }): MatchAction | undefined {
  if ((command.type === "chooseResources" || command.type === "chooseGold") && "id" in command && typeof command.id === "number" &&
      Number.isSafeInteger(command.id) && "cards" in command && validResourceCounts(command.cards)) {
    return { type: "chooseResources", id: command.id, cards: command.cards };
  }
}
