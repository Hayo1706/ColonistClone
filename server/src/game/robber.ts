import { rulesForPlayer } from "./playerRules";
import type { MatchPolicy } from "./matchPolicy";
import { samePosition, type BoardPosition } from "../../../shared/board";
import { tileVertices } from "../../../shared/boardGraph";
import { cardTypes } from "../../../shared/cards";
import { matchConfig, resourceCount, validResourceCounts, type MatchAction, type CardCounts, type RobberStep } from "../../../shared/match";
import { validResourceSelection } from "../../../shared/resourceSelection";
import type { CardEffects, DiscardEffect } from "./cardEffects";
import { score } from "./scoring/scoring";
import { draw } from "./random";
import { startOrResumeTurn, type MatchState } from "./turn/turns";
import { isPirateTarget, pirateNeighbors, pirateTargets } from "./seafarers/pirate";

export type RobberPhase = { rollId: number; discards: Record<string, number>; discardDeadline: number | null; victims?: { tile: BoardPosition; playerIds: string[] } };

export function robberDiscardDuration(state: MatchState) {
  return Math.max(matchConfig.robberDiscardMs, state.settings.turnSeconds * 500);
}

export function robberTargets(state: MatchState): BoardPosition[] {
  const protectedPlayers = new Set(state.players.filter(({ id }) =>
    rulesForPlayer(state, id).friendlyRobber && score(state, id, false) <= 2).map(({ id }) => id));
  const protectedVertices = new Set(state.buildings.filter(({ ownerId }) => protectedPlayers.has(ownerId)).map(({ vertex }) => vertex));
  const land = state.board.tiles.filter((tile) => !tile.fogged && !samePosition(tile, state.robber) &&
    !tileVertices(tile).some(({ id }) => protectedVertices.has(id))).map(({ q, r }) => ({ q, r }));
  // In Seafarers the same move can send the pirate to a sea hex instead.
  return [...land, ...pirateTargets(state, protectedPlayers)];
}

export function beginRobberPhase(state: MatchState, now: number): RobberPhase {
  const discards: Record<string, number> = {};
  for (const { id } of state.players) {
    const total = resourceCount(state.hands[id].resources);
    if (total > rulesForPlayer(state, id).discardLimit) discards[id] = Math.floor(total / 2);
  }
  const discardDeadline = Object.keys(discards).length > 0 ? now + robberDiscardDuration(state) : null;
  return { rollId: state.revision, discards, discardDeadline };
}

export function robberStepFor(state: MatchState, playerId: string): RobberStep | null {
  const phase = state.robberPhase;
  if (!phase) return null;
  if (phase.victims) {
    const { tile, playerIds } = phase.victims;
    return { type: "victim", tile, playerIds: state.players[state.activeSeat]?.id === playerId ? playerIds : [] };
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

function discardForRobber(state: MatchState, playerId: string, rollId: number, cards: CardCounts, now: number) {
  const phase = state.robberPhase;
  const required = phase?.discards[playerId] ?? 0;
  if (!phase || phase.rollId !== rollId || phase.discardDeadline === null || now >= phase.discardDeadline ||
      required === 0) return false;
  const hand = state.hands[playerId].resources;
  if (!validResourceSelection(cards, required, hand)) return false;
  for (const resource of cardTypes) {
    const count = cards[resource] ?? 0;
    if (count > 0) hand[resource] = (hand[resource] ?? 0) - count;
  }
  delete phase.discards[playerId];
  if (Object.keys(phase.discards).length === 0) phase.discardDeadline = null;
  return true;
}

function takeRandomResource(state: MatchState, hand: CardCounts) {
  const available = resourceCount(hand);
  let index = Math.floor(draw(state) * available);
  for (const resource of cardTypes) {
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
    const cards: CardCounts = {};
    for (let i = 0; i < required; i += 1) {
      const resource = takeRandomResource(state, state.hands[playerId].resources);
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

function moveRobber(state: MatchState, playerId: string, target: BoardPosition): false | CardEffects {
  if (!state.robberPhase || state.robberPhase.victims || state.robberPhase.discardDeadline !== null ||
      !robberTargets(state).some((tile) => samePosition(tile, target))) return false;

  const pirate = isPirateTarget(state, target);
  const vertices = new Set(tileVertices(target).map(({ id }) => id));
  // The robber robs the owners of buildings on its hex. The pirate also robs the owners of ships beside it.
  const neighbors = pirate ? pirateNeighbors(state, target)
    : new Set(state.buildings.filter(({ vertex }) => vertices.has(vertex)).map(({ ownerId }) => ownerId));
  const victims = state.players.filter(({ id }) => id !== playerId && neighbors.has(id) && resourceCount(state.hands[id].resources) > 0);
  if (pirate) state.pirate = { q: target.q, r: target.r };
  else state.robber = { q: target.q, r: target.r };
  if (victims.length > 1) {
    state.robberPhase.victims = { tile: { q: target.q, r: target.r }, playerIds: victims.map(({ id }) => id) };
    return {};
  }
  return finishRobbery(state, playerId, victims[0]?.id);
}

function chooseRobberVictim(state: MatchState, playerId: string, victimId: string): false | CardEffects {
  if (!state.robberPhase?.victims?.playerIds.includes(victimId)) return false;
  return finishRobbery(state, playerId, victimId);
}

function finishRobbery(state: MatchState, playerId: string, victimId?: string): CardEffects {
  state.robberPhase = null;
  if (!victimId) return {};
  const resource = takeRandomResource(state, state.hands[victimId].resources);
  if (!resource) return {};
  const own = state.hands[playerId].resources;
  own[resource] = (own[resource] ?? 0) + 1;
  return { theft: { fromPlayerId: victimId, toPlayerId: playerId, resource } };
}

export function applyDiscard(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "discard" }>, now: number): false | CardEffects {
  if (!discardForRobber(state, ownerId, action.rollId, action.cards, now)) return false;
  state.revision += 1;
  startOrResumeTurn(policy, state, now);
  return { discard: { rollId: action.rollId, players: { [ownerId]: action.cards }, automatic: false } };
}

export function applyRobberMove(policy: MatchPolicy, state: MatchState, ownerId: string, action: Extract<MatchAction, { type: "moveRobber" | "chooseRobberVictim" }>, now: number): false | CardEffects {
  if (state.deadline === null || now >= state.deadline) return false;
  const effects = action.type === "moveRobber" ? moveRobber(state, ownerId, action.target)
    : chooseRobberVictim(state, ownerId, action.playerId);
  if (!effects) return false;
  if (effects.theft) policy.receivedResources(state, effects.theft.toPlayerId);
  state.revision += 1;
  startOrResumeTurn(policy, state, now);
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
