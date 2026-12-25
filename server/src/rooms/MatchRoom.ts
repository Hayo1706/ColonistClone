import { activity, mention } from "../game/turn/activityLog";
import { isPrivateRoom, matchInstanceForRequest, verifyMatchJoin, type MatchAdmission, type MatchAdmissionBindings } from "../auth/matchAdmission";
import { applyLobbyAction, projectLobby, settleHost } from "./lobby";
import { createRoomLobby, matchLifetimeMs, restartMatch, updateGameSetup } from "./newGame";
import { resolveDefaultGame } from "../game/modes/defaultGame";
import type { CardEffects } from "../game/cardEffects";
import type { MatchState } from "../game/turn/turns";
import { matchConfig, type MatchMessage, type MatchPlayer } from "../../../shared/match";
import { parseMatchAction } from "./parseMatchAction";

// The verifiedActivity field also marks admitted local sockets.
type Attachment =
  | { playerId: string; verifiedActivity: true; joinedAt?: number }
  | { spectator: true; verifiedActivity: true; identity?: MatchPlayer; joinedAt?: number }
  | { instance: string; authDeadline: number; joining?: boolean };
const stateKey = "match";
const authWindowMs = 15_000;
const maxPendingSockets = 4;
const maxSpectatorSockets = matchConfig.maxSeatCount;
const maxRoomSockets = 2 * matchConfig.maxSeatCount + maxSpectatorSockets + maxPendingSockets;

function socketState(socket: WebSocket): Attachment | null {
  return socket.deserializeAttachment() as Attachment | null;
}

function socketPlayerId(socket: WebSocket) {
  const attachment = socketState(socket);
  return attachment && "playerId" in attachment && attachment.verifiedActivity ? attachment.playerId : undefined;
}

export class MatchRoom {
  private readonly cancelSignInDeadline = new Map<WebSocket, () => void>();

  constructor(private readonly ctx: DurableObjectState, private readonly env: MatchAdmissionBindings) {}

  async fetch(request: Request) {
    // Only the Worker's own room route sends a POST here. Players always arrive over a WebSocket.
    if (request.method === "POST") return this.open(request);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const instance = matchInstanceForRequest(request, this.env);
    if (!instance) return new Response("Match not found", { status: 404 });
    return this.ctx.blockConcurrencyWhile(async () => {
      const openSockets = this.ctx.getWebSockets().filter((socket) => {
        if (socket.readyState !== WebSocket.OPEN) return false;
        const attachment = socketState(socket);
        if (!attachment || (!("instance" in attachment) && !attachment.verifiedActivity)) {
          socket.close(1012, "Match sign-in required");
          return false;
        }
        return true;
      });
      const pending = openSockets.filter((socket) => {
        const attachment = socketState(socket);
        return attachment && "instance" in attachment;
      });
      if (openSockets.length >= maxRoomSockets || pending.length >= maxPendingSockets) {
        return new Response("Too many match connections", { status: 429 });
      }
      const authDeadline = Date.now() + authWindowMs;

      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ instance, authDeadline } satisfies Attachment);
      this.ctx.waitUntil(new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.cancelSignInDeadline.delete(server);
          this.reject(server, "Joining the match timed out. Reopen the game to try again.");
          resolve();
        }, authWindowMs);
        this.cancelSignInDeadline.set(server, () => {
          clearTimeout(timer);
          resolve();
        });
      }));
      return new Response(null, { status: 101, webSocket: client });
    });
  }

  private async open(request: Request) {
    const instance = matchInstanceForRequest(request, this.env);
    if (!instance || !isPrivateRoom(instance)) return new Response("Match not found", { status: 404 });
    return this.ctx.blockConcurrencyWhile(async () => {
      if (await this.load()) return new Response("Room already open", { status: 409 });
      await this.save(createRoomLobby({ godMode: new URL(request.url).searchParams.has("god") }));
      return new Response(null, { status: 201 });
    });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > 4096) return;
    let command: unknown;
    try { command = JSON.parse(message); } catch { return; }
    if (!command || typeof command !== "object" || !("type" in command)) return;

    const attachment = socketState(socket);
    if (!attachment) return;
    if ("instance" in attachment) {
      if (Date.now() >= attachment.authDeadline) {
        this.reject(socket, "Joining the match timed out. Reopen the game to try again.");
        return;
      }
      if (command.type !== "join" || attachment.joining || !("token" in command) || typeof command.token !== "string") return;
      socket.serializeAttachment({ ...attachment, joining: true } satisfies Attachment);
      const name = "name" in command && typeof command.name === "string" ? command.name : undefined;
      const admission = await verifyMatchJoin(this.env, attachment.instance, command.token, name).catch(() => undefined);
      if (!admission || Date.now() >= attachment.authDeadline) {
        this.reject(socket, "Could not verify your access to this match.");
        return;
      }
      await this.ctx.blockConcurrencyWhile(async () => {
        if (Date.now() >= attachment.authDeadline) {
          this.reject(socket, "Joining the match timed out. Reopen the game to try again.");
          return;
        }
        return this.join(socket, admission, attachment.instance);
      });
      return;
    }

    if (!attachment.verifiedActivity) {
      socket.close(1012, "Match sign-in required");
      return;
    }
    if (!("revision" in command) || typeof command.revision !== "number" ||
        !Number.isSafeInteger(command.revision) || command.revision < 0) return;
    const { revision } = command;
    const action = parseMatchAction(command);
    if (!action) return;
    const spectating = "spectator" in attachment;
    const playerId = spectating ? attachment.identity?.id : attachment.playerId;
    // Spectators may only prepare the next game.
    if (!playerId || spectating && action.type !== "newGame" && action.type !== "updateGameSetup" &&
        action.type !== "setReady" && action.type !== "setSpectating") return;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state || !spectating && !state.players.some(({ id }) => id === playerId)) return;
      const staleSetup = revision > state.revision || revision < (state.gameStartRevision ?? 0);
      if (action.type === "setReady" || action.type === "setSpectating") {
        const refusal = staleSetup ? "The match changed. Try again."
          : applyLobbyAction(state, this.roomRoster(state).roster, playerId, action);
        if (refusal) {
          this.send(socket, { type: "error", message: refusal });
          return;
        }
        this.extendLifetime(state);
        await this.ctx.storage.put(stateKey, state);
        this.broadcast(state);
        return;
      }
      if (action.type === "updateGameSetup") {
        const { roster } = this.roomRoster(state);
        if (staleSetup || !projectLobby(state, roster).players.some(({ id }) => id === playerId) ||
            !updateGameSetup(state, action.change, roster)) {
          this.send(socket, { type: "error", message: "The settings could not be updated. Review the current setup and try again." });
          return;
        }
        this.extendLifetime(state);
        await this.ctx.storage.put(stateKey, state);
        this.broadcast(state);
        return;
      }
      if (action.type === "newGame") {
        const { roster, identities } = this.roomRoster(state);
        const lobby = projectLobby(state, roster);
        if (revision !== state.revision) {
          this.send(socket, { type: "error", message: "The match changed. Try starting a new game again." });
          return;
        }
        if (!state.awaitingNewGame && !state.winnerId && !action.confirmReset) {
          this.send(socket, { type: "error", message: "Confirm that you want to reset the current game." });
          return;
        }
        if (action.setupRevision !== undefined && action.setupRevision !== (state.gameSetupDraft?.revision ?? 0)) {
          this.send(socket, { type: "error", message: "The settings changed. Review them before starting a new game." });
          return;
        }
        if (playerId !== lobby.hostId) {
          this.send(socket, { type: "error", message: "Only the host can start the game." });
          return;
        }
        const { players } = lobby;
        const waitingFor = players.filter(({ id }) => !lobby.readyIds.includes(id)).map(({ name }) => name);
        if (waitingFor.length) {
          this.send(socket, { type: "error", message: `Waiting for ${waitingFor.join(", ")} to be ready.` });
          return;
        }
        const next = restartMatch(state, action.settings, players.length, players);
        if (!next) {
          this.send(socket, { type: "error", message: action.settings.cheatMode
            ? "This board could not offer three enabled cheats. Enable another cheat or try again."
            : "That map is unavailable." });
          return;
        }
        const connected = new Set(roster.map(({ id }) => id));
        const ready = this.allSeatedOnline(next, connected);
        const seated = new Set(next.players.map(({ id }) => id));
        next.lobby = { hostId: state.lobby?.hostId ?? playerId, readyIds: [], spectatorIds: state.lobby?.spectatorIds ?? [] };
        next.spectatorIds = roster.filter(({ id }) => !seated.has(id)).map(({ id }) => id);
        if (ready) resolveDefaultGame(next.settings).lifecycle.resume(next, Date.now());
        await this.save(next, ready);
        for (const [peer, { identity, joinedAt }] of identities) {
          peer.serializeAttachment(seated.has(identity.id)
            ? { playerId: identity.id, verifiedActivity: true, joinedAt } satisfies Attachment
            : { spectator: true, verifiedActivity: true, identity, joinedAt } satisfies Attachment);
        }
        this.broadcast(next, undefined, { gameStarted: true });
        return;
      }
      const game = resolveDefaultGame(state.settings).lifecycle;
      const now = Date.now();
      const ready = this.allSeatedOnline(state);
      const prepared = game.prepareAction(state, playerId, action, now, ready);
      if (prepared.error) {
        this.send(socket, { type: "error", message: prepared.error });
        return;
      }
      if (prepared.expired) {
        await this.save(state);
        this.broadcast(state, undefined, prepared.expired);
        if (prepared.handled) return;
      }
      const effects = game.applyAction(state, playerId, action, now, revision, ready);
      if (!effects) {
        this.send(socket, { type: "error", message: "That action is unavailable this turn." });
        return;
      }
      this.extendLifetime(state);
      await this.save(state);
      this.broadcast(state, undefined, effects);
    });
  }

  async webSocketClose(socket: WebSocket, code: number, reason: string) {
    this.clearSignInTimer(socket);
    const attachment = socketState(socket);
    if (socket.readyState !== WebSocket.CLOSED && code !== 1006 && code !== 1005) socket.close(code, reason);
    if (!attachment || "instance" in attachment || !attachment.verifiedActivity) return;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state) return;
      const departedId = "spectator" in attachment ? attachment.identity?.id : attachment.playerId;
      const rosterChanged = departedId !== undefined && !this.roomRoster(state, socket).roster.some(({ id }) => id === departedId);
      if ("spectator" in attachment) {
        this.broadcast(state, socket);
        return;
      }
      if (this.allSeatedOnline(state, this.connectedPlayerIds(socket))) {
        if (rosterChanged) this.broadcast(state, socket);
        return;
      }
      const now = Date.now();
      const { expired, changed } = resolveDefaultGame(state.settings).lifecycle.disconnected(state, now);
      if (changed) await this.save(state);
      this.broadcast(state, socket, expired);
    });
  }

  async webSocketError(socket: WebSocket) {
    await this.webSocketClose(socket, 1011, "Connection error");
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const state = await this.load();
      if (!state) return;
      const ready = this.allSeatedOnline(state);
      const result = resolveDefaultGame(state.settings).lifecycle.alarm(state, now, ready);
      await this.save(state);
      if (result.broadcast) this.broadcast(state, undefined, result.effects);
    });
  }

  private async join(socket: WebSocket, admission: MatchAdmission, instance: string) {
    if (socket.readyState !== WebSocket.OPEN) return;
    let { identity } = admission;
    const saved = await this.load();
    // A mistyped or expired code must not quietly open a new, empty lobby.
    if (!saved && isPrivateRoom(instance)) {
      this.reject(socket, "This lobby doesn't exist or has closed.");
      return;
    }
    const state = saved ?? createRoomLobby(admission.development);
    const seat = state.players.findIndex(({ id }) => id === identity.id);
    if (!identity.name) {
      const { roster } = this.roomRoster(state);
      const players = [...state.players, ...roster];
      const existing = players.find(({ id, name }) => id === identity.id && name && name !== "Spectator");
      const occupied = new Set(players.map(({ name }) => name));
      let number = 1;
      while (occupied.has(`Player ${number}`)) number += 1;
      identity = { ...identity, name: existing?.name ?? `Player ${number}` };
    } else if (isPrivateRoom(instance)) {
      identity = { ...identity, name: this.freeName(state, identity) };
    }
    if (seat === -1) {
      const seatLimit = state.playtestBots ? 1 : state.awaitingNewGame ? matchConfig.maxSeatCount : state.seatCount;
      if (state.players.length >= seatLimit || state.spectatorIds?.includes(identity.id)) {
        const spectators = this.ctx.getWebSockets().filter((peer) => {
          const attachment = socketState(peer);
          return peer.readyState === WebSocket.OPEN && attachment && "spectator" in attachment;
        });
        if (spectators.length >= maxSpectatorSockets) {
          this.reject(socket, "All spectator slots are in use.");
          return;
        }
        this.clearSignInTimer(socket);
        socket.serializeAttachment({
          spectator: true, verifiedActivity: true, identity,
          joinedAt: Date.now(),
        } satisfies Attachment);
        this.broadcast(state);
        return;
      }
      state.players.push(identity);
      activity(state)`${mention(identity.id)} joined the room.`;
    } else {
      state.players[seat] = identity;
    }
    resolveDefaultGame(state.settings).lifecycle.initializePlayer(state, identity.id);

    this.clearSignInTimer(socket);
    socket.serializeAttachment({ playerId: identity.id, verifiedActivity: true, joinedAt: Date.now() } satisfies Attachment);
    settleHost(state, this.roomRoster(state).roster);
    const now = Date.now();
    const expired = resolveDefaultGame(state.settings).lifecycle.connected(state, now, this.allSeatedOnline(state));
    this.extendLifetime(state);
    await this.save(state);
    this.broadcast(state, undefined, expired);
  }

  // Guests type their own names, so number the second one to pick the same name.
  private freeName(state: MatchState, { id, name }: MatchPlayer) {
    const taken = new Set([...state.players, ...this.roomRoster(state).roster]
      .filter((player) => player.id !== id).map((player) => player.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    let number = 2;
    while (taken.has(`${name} ${number}`.toLowerCase())) number += 1;
    return `${name} ${number}`;
  }

  private connectedPlayerIds(excluded?: WebSocket) {
    return new Set(this.ctx.getWebSockets()
      .filter((socket) => socket !== excluded && socket.readyState === WebSocket.OPEN)
      .map(socketPlayerId)
      .filter((playerId) => playerId !== undefined));
  }

  private allSeatedOnline(state: MatchState, connected = this.connectedPlayerIds()) {
    return resolveDefaultGame(state.settings).lifecycle.isReady(state, connected);
  }

  // Only people keep a room alive. Alarms and bots do not, so an abandoned room still expires. The alarm
  // may still be set for an earlier time, and it then reschedules itself.
  private extendLifetime(state: MatchState) {
    state.expiresAt = Date.now() + matchLifetimeMs;
  }

  private async save(state: MatchState, ready = this.allSeatedOnline(state)) {
    const expiresAt = state.expiresAt ??= Date.now() + matchLifetimeMs;
    const now = Date.now();
    const gameDeadline = resolveDefaultGame(state.settings).lifecycle.prepareSave(state, now, ready);
    const deadline = Math.min(gameDeadline, expiresAt);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put(stateKey, state);
      await storage.setAlarm(deadline);
    });
  }

  private async load() {
    const state = await this.ctx.storage.get<MatchState>(stateKey);
    if (!state) return;
    const now = Date.now();
    if (state.expiresAt !== undefined && state.expiresAt <= now) {
      await this.ctx.storage.transaction(async (storage) => {
        await storage.delete(stateKey);
        await storage.deleteAlarm();
      });
      for (const socket of this.ctx.getWebSockets()) {
        const attachment = socketState(socket);
        if (!attachment || "instance" in attachment) continue;
        socket.serializeAttachment(null);
        this.reject(socket, "This match expired. Reopen the game to start a new one.");
      }
      return;
    }
    return state;
  }

  private roomRoster(state: MatchState, excluded?: WebSocket) {
    const seated = new Map(state.players.map((player) => [player.id, player]));
    const identities = new Map<WebSocket, { identity: MatchPlayer; joinedAt: number }>();
    const sockets = this.ctx.getWebSockets().filter((socket) => socket !== excluded && socket.readyState === WebSocket.OPEN);
    for (const socket of sockets) {
      const attachment = socketState(socket);
      if (!attachment || "instance" in attachment || !attachment.verifiedActivity) continue;
      if ("spectator" in attachment && !attachment.identity) {
        socket.close(1012, "Reconnect to update the room roster.");
        continue;
      }
      const identity = "spectator" in attachment ? attachment.identity : seated.get(attachment.playerId);
      if (identity) identities.set(socket, { identity, joinedAt: attachment.joinedAt ?? 0 });
    }
    const ordered = [...identities.values()].sort((a, b) => a.joinedAt - b.joinedAt || a.identity.id.localeCompare(b.identity.id));
    const connected = new Map(ordered.map(({ identity }) => [identity.id, identity]));
    const roster = [
      ...state.players.filter(({ id }) => connected.has(id)),
      ...[...connected.values()].filter(({ id }) => !seated.has(id)),
    ];
    return { sockets, roster, identities };
  }

  private broadcast(state: MatchState, excluded?: WebSocket, effects?: CardEffects) {
    const serverNow = Date.now();
    const ready = this.allSeatedOnline(state, this.connectedPlayerIds(excluded));
    const { sockets, roster } = this.roomRoster(state, excluded);
    const game = resolveDefaultGame(state.settings);
    const project = game.snapshotForPlayers(state, ready, serverNow, roster, effects);
    const lobby = projectLobby(state, roster);
    const snapshotFor = (playerId?: string) => ({ ...project(playerId), lobby });
    let spectatorSnapshot: ReturnType<typeof snapshotFor> | undefined;
    for (const socket of sockets) {
      const playerId = socketPlayerId(socket);
      if (playerId) this.send(socket, snapshotFor(playerId));
      else {
        const attachment = socketState(socket);
        if (attachment && "spectator" in attachment && attachment.verifiedActivity) {
          spectatorSnapshot ??= snapshotFor();
          this.send(socket, { ...spectatorSnapshot, spectatorId: attachment.identity?.id });
        }
      }
    }
  }

  private send(socket: WebSocket, message: MatchMessage) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  private clearSignInTimer(socket: WebSocket) {
    this.cancelSignInDeadline.get(socket)?.();
    this.cancelSignInDeadline.delete(socket);
  }

  private reject(socket: WebSocket, message: string) {
    this.clearSignInTimer(socket);
    if (socket.readyState !== WebSocket.OPEN) return;
    this.send(socket, { type: "error", message });
    socket.close(1008, "Match sign-in failed");
  }
}
