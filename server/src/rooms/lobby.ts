import {
  botForDraftSlot, defaultBotDifficulty, isMatchBot, matchConfig, type LobbySnapshot, type MatchAction, type MatchPlayer,
} from "../../../shared/match";
import type { MatchState } from "../game/turn/turns";

type LobbyAction = Extract<MatchAction, { type: "setReady" | "setSpectating" }>;

export function parseLobbyAction(command: { type: unknown }): LobbyAction | undefined {
  if (command.type === "setReady") {
    if (!("ready" in command) || typeof command.ready !== "boolean") return;
    return { type: "setReady", ready: command.ready };
  }
  if (command.type === "setSpectating") {
    if (!("playerId" in command) || typeof command.playerId !== "string" ||
        !("spectating" in command) || typeof command.spectating !== "boolean") return;
    return { type: "setSpectating", playerId: command.playerId, spectating: command.spectating };
  }
}

// Who plays the next game. The lineup keeps its order, connected newcomers take the free seats after it,
// and everyone else watches. The saved host gets the role back after a reconnect. Until then the
// longest-connected seated player stands in, so a lobby never waits on someone who left.
export function projectLobby(state: MatchState, roster: readonly MatchPlayer[]): LobbySnapshot {
  const { hostId: savedHostId, readyIds = [], spectatorIds = [] } = state.lobby ?? {};
  const people = roster.filter(({ id }) => !spectatorIds.includes(id));
  const lineup = state.gameSetupDraft?.seatLineup ?? state.players.map(({ id }) => id);
  const seats = new Map<string, MatchPlayer>();
  for (const id of lineup) {
    const player = people.find((person) => person.id === id) ?? draftBot(state, id);
    if (player) seats.set(player.id, player);
  }
  for (const person of people) seats.set(person.id, person);
  const players = [...seats.values()].slice(0, matchConfig.maxSeatCount);

  const seatedIds = new Set(players.map(({ id }) => id));
  const candidates = people.filter(({ id }) => seatedIds.has(id)).map(({ id }) => id);
  const hostId = candidates.find((id) => id === savedHostId) ?? candidates[0];
  return {
    hostId,
    nextHostId: candidates.find((id) => id !== hostId),
    players,
    readyIds: players.map(({ id }) => id).filter((id) => id === hostId || isMatchBot(id) || readyIds.includes(id)),
    spectators: roster.filter(({ id }) => !seatedIds.has(id)),
  };
}

function draftBot(state: MatchState, id: string | null): MatchPlayer | undefined {
  const bot = id === null ? undefined : state.players.find((player) => player.id === id && isMatchBot(id)) ?? botForDraftSlot(id);
  return bot && { ...bot, difficulty: state.gameSetupDraft?.botDifficulties?.[bot.id] ?? bot.difficulty ?? defaultBotDifficulty };
}

// Saves the first host, and the next one after a host steps down.
export function settleHost(state: MatchState, roster: readonly MatchPlayer[]) {
  const lobby = lobbyChoices(state);
  if (lobby.hostId === undefined || lobby.spectatorIds.includes(lobby.hostId)) lobby.hostId = projectLobby(state, roster).hostId;
}

/** Applies the change and returns nothing, or returns why it was refused. */
export function applyLobbyAction(state: MatchState, roster: readonly MatchPlayer[], actorId: string, action: LobbyAction) {
  const view = projectLobby(state, roster);
  const lobby = lobbyChoices(state);
  if (action.type === "setReady") {
    if (!view.players.some(({ id }) => id === actorId)) return "Take a seat before getting ready.";
    lobby.readyIds = lobby.readyIds.filter((id) => id !== actorId);
    if (action.ready) lobby.readyIds.push(actorId);
    return;
  }
  const { playerId, spectating } = action;
  if (playerId !== actorId && actorId !== view.hostId) return "Only the host can move other players.";
  if (!roster.some(({ id }) => id === playerId)) return "That player is no longer connected.";
  if (!spectating && view.players.length >= matchConfig.maxSeatCount) return "Every seat is taken.";
  lobby.spectatorIds = lobby.spectatorIds.filter((id) => id !== playerId);
  if (spectating) lobby.spectatorIds.push(playerId);
  lobby.readyIds = lobby.readyIds.filter((id) => id !== playerId);
  settleHost(state, roster);
}

function lobbyChoices(state: MatchState) {
  return state.lobby ??= { readyIds: [], spectatorIds: [] };
}
