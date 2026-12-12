import { validResourceCounts } from "./resources/resourceBank";
import { resetDryStreak } from "./resources/dryStreak";
import { resourceTypes, samePosition, type BoardPosition } from "../../../shared/board";
import { tileVertices } from "../../../shared/boardGraph";
import { matchConfig, type MatchAction, type ResourceCounts, type RobberStep } from "../../../shared/match";
import type { CardEffects, DiscardEffect } from "./cardEffects";
import { cardCounts, score } from "./scoring/scoring";
import { startOrResumeTurn, type MatchState } from "./turn/turns";

export type RobberPhase = { rollId: number; discards: Record<string, number>; discardDeadline: number | null; victims?: string[] };

export function robberDiscardDuration(state: MatchState) {
  return Math.max(matchConfig.robberDiscardMs, state.settings.turnSeconds * 500);
}

export function robberTargets(state: MatchState): BoardPosition[] {
  const protectedPlayers = new Set(state.settings.friendlyRobber
    ? state.players.filter(({ id }) => score(state, id, false) <= 2).map(({ id }) => id) : []);
  const protectedVertices = new Set(state.buildings.filter(({ ownerId }) => protectedPlayers.has(ownerId)).map(({ vertex }) => vertex));
  return state.board.tiles.filter((tile) => !tile.fogged && !samePosition(tile, state.robber) &&
    !tileVertices(tile).some(({ id }) => protectedVertices.has(id))).map(({ q, r }) => ({ q, r }));
}

export function beginRobberPhase(state: MatchState, now: number): RobberPhase {
  const discards: Record<string, number> = {};
  for (const { id } of state.players) {
    const { resourceCount } = cardCounts(state.hands[id]);
    if (resourceCount > state.settings.maxCards) discards[id] = Math.floor(resourceCount / 2);
  }
  const discardDeadline = Object.keys(discards).length > 0 ? now + robberDiscardDuration(state) : null;
  return { rollId: state.revision, discards, discardDeadline };
}

export function robberStepFor(state: MatchState, playerId: string): RobberStep | null {
  const phase = state.robberPhase;
  if (!phase) return null;
  if (phase.victims?.length) {
    return { type: "victim", playerIds: state.players[state.activeSeat]?.id === playerId ? phase.victims : [] };
  }
  const playersRemaining = Object.keys(phase.discards).length;
  if (phase.discardDeadline !== null) {
    return {
      type: "discard", rollId: phase.rollId, required: phase.discards[playerId] ?? 0,
      playersRemaining, deadline: phase.discardDeadline,
    };
  }
  return { type: "move", targets: state.players[state.activeSeat]?.id === playerId ? robberTargets(state) : [] };
}

function discardForRobber(state: MatchState, playerId: string, rollId: number, cards: ResourceCounts, now: number) {
  const phase = state.robberPhase;
  const required = phase?.discards[playerId] ?? 0;
  if (!phase || phase.rollId !== rollId || phase.discardDeadline === null || now >= phase.discardDeadline ||
      required === 0 || !validResourceCounts(cards)) return false;
  const hand = state.hands[playerId].resources;
  let total = 0;
  for (const resource of resourceTypes) {
    const count = cards[resource] ?? 0;
    if (count > (hand[resource] ?? 0)) return false;
    total += count;
  }
  if (total !== required) return false;
  for (const resource of resourceTypes) {
    const count = cards[resource] ?? 0;
    if (count > 0) hand[resource] = (hand[resource] ?? 0) - count;
  }
  delete phase.discards[playerId];
  if (Object.keys(phase.discards).length === 0) phase.discardDeadline = null;
  return true;
}

function takeRandomResource(hand: ResourceCounts) {
  const available = resourceTypes.reduce((total, resource) => total + (hand[resource] ?? 0), 0);
  let index = Math.floor(Math.random() * available);
  for (const resource of resourceTypes) {
    const count = hand[resource] ?? 0;
    if (index < count) {
      hand[resource] = count - 1;
      return resource;
    }
    index -= count;
  }
}

export function expireRobberDiscards(state: MatchState, now: number): DiscardEffect | undefined {
  const phase = state.robberPhase;
  if (!phase || phase.discardDeadline === null || now < phase.discardDeadline) return;
  const players: DiscardEffect["players"] = {};
  for (const [playerId, required] of Object.entries(phase.discards)) {
    const cards: ResourceCounts = {};
    for (let i = 0; i < required; i += 1) {
      const resource = takeRandomResource(state.hands[playerId].resources);
      if (resource === undefined) break;
      cards[resource] = (cards[resource] ?? 0) + 1;
    }
    players[playerId] = cards;
  }
  phase.discards = {};
  phase.discardDeadline = null;
  state.revision += 1;
  return { rollId: phase.rollId, players, automatic: true };
}

export function moveRobber(state: MatchState, playerId: string, target: BoardPosition): false | CardEffects {
  if (!state.robberPhase || state.robberPhase.victims?.length || state.robberPhase.discardDeadline !== null ||
      !robberTargets(state).some((tile) => samePosition(tile, target))) return false;

  const vertices = new Set(tileVertices(target).map(({ id }) => id));
  const neighbors = new Set(state.buildings.filter(({ vertex }) => vertices.has(vertex)).map(({ ownerId }) => ownerId));
  const victims = state.players.filter(({ id }) => id !== playerId && neighbors.has(id) && cardCounts(state.hands[id]).resourceCount > 0);
  state.robber = { q: target.q, r: target.r };
  if (victims.length > 1) {
    state.robberPhase.victims = victims.map(({ id }) => id);
    return {};
  }
  return finishRobbery(state, playerId, victims[0]?.id);
}

export function chooseRobberVictim(state: MatchState, playerId: string, victimId: string): false | CardEffects {
  if (!state.robberPhase?.victims?.includes(victimId)) return false;
  return finishRobbery(state, playerId, victimId);
}

function finishRobbery(state: MatchState, playerId: string, victimId?: string): CardEffects {
  state.robberPhase = null;
  if (!victimId) return {};
  const resource = takeRandomResource(state.hands[victimId].resources);
  if (!resource) return {};
  const own = state.hands[playerId].resources;
  own[resource] = (own[resource] ?? 0) + 1;
  return { theft: { fromPlayerId: victimId, toPlayerId: playerId, resource } };
}

export function applyDiscard(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "discard" }>, now: number): false | CardEffects {
  if (!discardForRobber(state, ownerId, action.rollId, action.cards, now)) return false;
  state.revision += 1;
  startOrResumeTurn(state, now);
  return { discard: { rollId: action.rollId, players: { [ownerId]: action.cards }, automatic: false } };
}

export function applyRobberMove(state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "moveRobber" | "chooseRobberVictim" }>, now: number): false | CardEffects {
  if (state.deadline === null || now >= state.deadline) return false;
  const effects = action.type === "moveRobber" ? moveRobber(state, ownerId, action.target)
    : chooseRobberVictim(state, ownerId, action.playerId);
  if (!effects) return false;
  if (effects.theft) resetDryStreak(state, effects.theft.toPlayerId);
  state.revision += 1;
  startOrResumeTurn(state, now);
  return effects;
}

export function parseRobberAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "discard" && "rollId" in command && typeof command.rollId === "number" &&
      Number.isSafeInteger(command.rollId) && "cards" in command && validResourceCounts(command.cards)) {
    return { type: "discard", rollId: command.rollId, cards: command.cards };
  }
  if (command.type === "chooseRobberVictim" && "playerId" in command && typeof command.playerId === "string") {
    return { type: "chooseRobberVictim", playerId: command.playerId };
  }
  if (command.type === "moveRobber" && "target" in command && command.target &&
      typeof command.target === "object" && "q" in command.target && "r" in command.target) {
    const { q, r } = command.target;
    if (typeof q !== "number" || typeof r !== "number" || !Number.isSafeInteger(q) || !Number.isSafeInteger(r)) return;
    return { type: "moveRobber", target: { q, r } };
  }
}
