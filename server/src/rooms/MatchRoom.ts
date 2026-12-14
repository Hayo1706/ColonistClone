import { activity, mention } from "../game/turn/activityLog";
import { verifyActivityPlayer } from "../auth/verifyActivityPlayer";
import { createRoomLobby, matchLifetimeMs, restartMatch, updateGameSetup } from "./newGame";
import { applyMatchAction } from "../game/turn/applyMatchAction";
import type { CardEffects } from "../game/cardEffects";
import { robberDiscardDuration } from "../game/robber";
import { checkVictory } from "../game/scoring/scoring";
import { restockGodHands } from "../game/resources/resourceBank";
import { advanceExpiredDeadline, createMatch, emptyHand, nextDeadline, pauseTurn, startOrResumeTurn, waitingForTrade, type MatchState } from "../game/turn/turns";
import { startingRobberTile } from "../../../shared/board";
import { botForDraftSlot, defaultMatchSettings, isMatchBot, localBotMatchPrefix, localGodBotMatchPrefix, localGodMatchPrefix, matchConfig, minTurnSeconds, tradeResponseMs, type MatchMessage, type MatchPlayer } from "../../../shared/match";
import { matchSnapshotForPlayers } from "./matchSnapshot";
import { playtestBotAction } from "./playtestBots";
import { parseMatchAction } from "./parseMatchAction";

type Bindings = { CLIENT_ID: string; DISCORD_BOT_TOKEN?: string; LOCAL_MATCHES?: string };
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

  constructor(private readonly ctx: DurableObjectState, private readonly env: Bindings) {}

  async fetch(request: Request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const instance = new URL(request.url).pathname.split("/").at(-1) ?? "";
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
          this.reject(server, "Match sign-in timed out. Relaunch the Activity.");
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

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > 4096) return;
    let command: unknown;
    try { command = JSON.parse(message); } catch { return; }
    if (!command || typeof command !== "object" || !("type" in command)) return;

    const attachment = socketState(socket);
    if (!attachment) return;
    if ("instance" in attachment) {
      if (Date.now() >= attachment.authDeadline) {
        this.reject(socket, "Match sign-in timed out. Relaunch the Activity.");
        return;
      }
      if (command.type !== "join" || attachment.joining || !("token" in command) || typeof command.token !== "string") return;
      socket.serializeAttachment({ ...attachment, joining: true } satisfies Attachment);
      const identity = await this.identify(command.token, attachment.instance).catch(() => undefined);
      if (!identity || Date.now() >= attachment.authDeadline) {
        this.reject(socket, "Could not verify access to this Discord Activity.");
        return;
      }
      await this.ctx.blockConcurrencyWhile(async () => {
        if (Date.now() >= attachment.authDeadline) {
          this.reject(socket, "Match sign-in timed out. Relaunch the Activity.");
          return;
        }
        const godMode = this.env.LOCAL_MATCHES === "true" && attachment.instance.startsWith(localGodMatchPrefix);
        const playtestBots = this.env.LOCAL_MATCHES === "true" &&
          (attachment.instance.startsWith(localBotMatchPrefix) || attachment.instance.startsWith(localGodBotMatchPrefix));
        return this.join(socket, identity, godMode, playtestBots);
      });
      return;
    }

    if (!attachment.verifiedActivity) {
      socket.close(1012, "Match sign-in required");
      return;
    }
    if ("spectator" in attachment) return;
    if (!("revision" in command) || typeof command.revision !== "number" ||
        !Number.isSafeInteger(command.revision) || command.revision < 0) return;
    const { revision } = command;
    const action = parseMatchAction(command);
    if (!action) return;
    const playerId = attachment.playerId;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state || !state.players.some(({ id }) => id === playerId)) return;
      if (action.type === "updateGameSetup") {
        if (revision > state.revision || revision < (state.gameStartRevision ?? 0) ||
            !updateGameSetup(state, action.change, action.change.seatLineup ? this.roomRoster(state).roster : undefined)) {
          this.send(socket, { type: "error", message: "The settings could not be updated. Review the current setup and try again." });
          return;
        }
        await this.ctx.storage.put(stateKey, state);
        this.broadcast(state);
        return;
      }
      if (action.type === "newGame") {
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
        const seatCount = action.seatCount ?? Math.max(state.seatCount, state.players.length);
        const { roster, identities } = this.roomRoster(state);
        const defaultPlayers = roster.slice(0, seatCount);
        if (action.seatPlayerIds &&
            (action.seatPlayerIds.length !== defaultPlayers.length ||
              defaultPlayers.some(({ id }, index) => id !== action.seatPlayerIds?.[index]))) {
          this.send(socket, { type: "error", message: "The connected players changed. Review the seats and try again." });
          return;
        }
        const rosterById = new Map(roster.map((player) => [player.id, player]));
        const botsById = new Map(state.players.filter(({ id }) => isMatchBot(id)).map((bot) => [bot.id, bot]));
        const players = action.seatLineup ? [] : defaultPlayers;
        const picked = new Set<string>();
        for (const id of action.seatLineup?.slice(0, seatCount) ?? []) {
          if (id === null) continue;
          const player = rosterById.get(id) ?? botsById.get(id) ?? botForDraftSlot(id);
          if (!player || picked.has(player.id)) {
            this.send(socket, { type: "error", message: "The lineup changed. Review the seats and try again." });
            return;
          }
          picked.add(player.id);
          players.push(player);
        }
        if (!players.some(({ id }) => rosterById.has(id))) {
          this.send(socket, { type: "error", message: "Include at least one connected player in the selected seats." });
          return;
        }
        if (players.length < seatCount && (action.seatLineup || !state.playtestBots)) {
          this.send(socket, { type: "error", message: "Fill every selected seat with a connected player or a bot." });
          return;
        }
        const next = restartMatch(state, action.settings, seatCount, players);
        if (!next) {
          this.send(socket, { type: "error", message: "That map is unavailable." });
          return;
        }
        const connected = new Set(roster.map(({ id }) => id));
        const ready = this.allSeatedOnline(next, connected);
        const seated = new Set(next.players.map(({ id }) => id));
        next.spectatorIds = roster.filter(({ id }) => !seated.has(id)).map(({ id }) => id);
        if (ready) startOrResumeTurn(next, Date.now());
        await this.save(next, ready);
        for (const [peer, { identity, joinedAt }] of identities) {
          peer.serializeAttachment(seated.has(identity.id)
            ? { playerId: identity.id, verifiedActivity: true, joinedAt } satisfies Attachment
            : { spectator: true, verifiedActivity: true, identity, joinedAt } satisfies Attachment);
        }
        this.broadcast(next, undefined, { gameStarted: true });
        return;
      }
      if (state.awaitingNewGame) {
        this.send(socket, { type: "error", message: "Create a game before playing." });
        return;
      }
      const now = Date.now();
      const ready = this.allSeatedOnline(state);
      const expired = advanceExpiredDeadline(state, now, ready);
      if (expired) {
        await this.save(state);
        this.broadcast(state, undefined, expired);
        if (action.type === "roll" && state.roll?.turn === state.turn) return;
        if (action.type === "discard" && action.rollId === expired.discard?.rollId &&
            expired.discard.players[playerId]) return;
        if (action.type === "chooseResources" && expired.resourceChoicePayouts) return;
      }
      // Discards and independent offers can arrive from the same snapshot.
      const independent = action.type === "discard" || action.type === "chooseResources" || action.type === "offerTrade" || action.type === "replyTrade";
      const purchaseInTurn = action.type === "buyDevelopment" && action.purchaseId !== undefined &&
        revision >= state.turnStartRevision;
      const validRevision = revision === state.revision || (revision < state.revision && (independent || purchaseInTurn));
      const allowed = ready || action.type === "chooseResources" || (action.type === "replyTrade" && action.reply === "decline");
      const effects = allowed && validRevision &&
        applyMatchAction(state, playerId, action, now, revision, ready);
      if (!effects) {
        this.send(socket, { type: "error", message: "That action is unavailable this turn." });
        return;
      }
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
      if (rosterChanged) await this.clearDraftSeatCount(state);
      if ("spectator" in attachment) {
        this.broadcast(state, socket);
        return;
      }
      if (this.allSeatedOnline(state, this.connectedPlayerIds(socket))) {
        if (rosterChanged) this.broadcast(state, socket);
        return;
      }
      const now = Date.now();
      const expired = advanceExpiredDeadline(state, now, false);
      const paused = state.deadline !== null;
      pauseTurn(state, now);
      if (expired || paused) await this.save(state);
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
      const deadline = nextDeadline(state);
      const ready = this.allSeatedOnline(state);
      if (deadline !== null && deadline <= now) {
        const expired = advanceExpiredDeadline(state, now, ready);
        if (!ready) pauseTurn(state, now);
        await this.save(state);
        this.broadcast(state, undefined, expired);
        return;
      }
      const bot = ready ? playtestBotAction(state, now) : undefined;
      const effects = bot ? applyMatchAction(state, bot.playerId, bot.action, now) : undefined;
      await this.save(state);
      if (effects) this.broadcast(state, undefined, effects);
    });
  }

  private async identify(token: string, instance: string): Promise<MatchPlayer | undefined> {
    if (instance.startsWith("local-")) {
      if (this.env.LOCAL_MATCHES === "true" && /^guest:[\da-f-]{36}$/i.test(token)) {
        return { id: token, name: "" };
      }
      return;
    }
    return verifyActivityPlayer(this.env, instance, token);
  }

  private async join(socket: WebSocket, identity: MatchPlayer, godMode: boolean, playtestBots: boolean) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const state = await this.load() ?? createRoomLobby(godMode, playtestBots);
    const joiningRoster = !this.roomRoster(state).roster.some(({ id }) => id === identity.id);
    const seat = state.players.findIndex(({ id }) => id === identity.id);
    if (!identity.name) {
      const { roster } = this.roomRoster(state);
      const players = [...state.players, ...roster];
      const existing = players.find(({ id, name }) => id === identity.id && name && name !== "Spectator");
      const occupied = new Set(players.map(({ name }) => name));
      let number = 1;
      while (occupied.has(`Player ${number}`)) number += 1;
      identity = { ...identity, name: existing?.name ?? `Player ${number}` };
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
        if (joiningRoster) await this.clearDraftSeatCount(state);
        this.broadcast(state);
        return;
      }
      state.players.push(identity);
      activity(state)`${mention(identity.id)} joined the room.`;
    } else {
      state.players[seat] = identity;
    }
    state.hands[identity.id] ??= emptyHand();

    this.clearSignInTimer(socket);
    socket.serializeAttachment({ playerId: identity.id, verifiedActivity: true, joinedAt: Date.now() } satisfies Attachment);
    if (joiningRoster) await this.clearDraftSeatCount(state);
    const now = Date.now();
    const expired = advanceExpiredDeadline(state, now, this.allSeatedOnline(state));
    if (!state.winnerId && this.allSeatedOnline(state)) startOrResumeTurn(state, now);
    await this.save(state);
    this.broadcast(state, undefined, expired);
  }

  private async clearDraftSeatCount(state: MatchState) {
    const draft = state.gameSetupDraft;
    if (draft?.seatCount === undefined) return;
    delete draft.seatCount;
    draft.revision = (draft.revision ?? 0) + 1;
    await this.ctx.storage.put(stateKey, state);
  }

  private connectedPlayerIds(excluded?: WebSocket) {
    return new Set(this.ctx.getWebSockets()
      .filter((socket) => socket !== excluded && socket.readyState === WebSocket.OPEN)
      .map(socketPlayerId)
      .filter((playerId) => playerId !== undefined));
  }

  private allSeatedOnline(state: MatchState, connected = this.connectedPlayerIds()) {
    if (state.awaitingNewGame) return false;
    return state.players.length === state.seatCount &&
      state.players.every(({ id }) => connected.has(id) || isMatchBot(id));
  }

  private async save(state: MatchState, ready = this.allSeatedOnline(state)) {
    restockGodHands(state);
    const expiresAt = state.expiresAt ??= Date.now() + matchLifetimeMs;
    const now = Date.now();
    const botPending = ready && playtestBotAction(state, now);
    const deadline = Math.min(nextDeadline(state) ?? Infinity, expiresAt, botPending ? now : Infinity);
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put(stateKey, state);
      await storage.setAlarm(deadline);
    });
  }

  private async load() {
    const state = await this.ctx.storage.get<MatchState & { goldPhase?: MatchState["resourceChoicePhase"] }>(stateKey);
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
    const migratedExpiry = state.expiresAt === undefined;
    state.expiresAt ??= now + matchLifetimeMs;
    // Every match saved before seat counts were persisted was a duel.
    const migratedSeatCount = state.seatCount === undefined;
    state.seatCount ??= 2;
    const migratedResourceChoice = state.goldPhase !== undefined;
    if (migratedResourceChoice) {
      state.resourceChoicePhase ??= state.goldPhase;
      delete state.goldPhase;
    }
    if (state.setup !== undefined) {
      let migrated = migratedSeatCount || migratedExpiry || migratedResourceChoice;
      const needsVictoryCheck = !state.settings || state.awardHolders === undefined;
      if (state.setup && state.setup.vertex === undefined) {
        const { index, city } = state.setup as unknown as { index: number; city: string | null };
        state.setup = { index, vertex: city ?? null };
        // All buildings made during the previous setup were starting cities.
        state.buildings.forEach((building) => { building.kind = "settlement"; });
        state.revision += 1;
        migrated = true;
      }
      if (!state.settings) {
        state.settings = defaultMatchSettings;
        state.winnerId = null;
        migrated = true;
      } else if (state.settings.turnSeconds === undefined) {
        state.settings = { ...state.settings, turnSeconds: defaultMatchSettings.turnSeconds };
        migrated = true;
      } else if (state.settings.turnSeconds < minTurnSeconds) {
        const extraMs = (minTurnSeconds - state.settings.turnSeconds) * 1000;
        state.settings = { ...state.settings, turnSeconds: minTurnSeconds };
        state.remainingMs += extraMs;
        if (state.deadline !== null) state.deadline += extraMs;
        migrated = true;
      }
      if (state.robber === undefined || state.robberPhase === undefined) {
        state.robber = startingRobberTile(state.board);
        state.robberPhase = null;
        migrated = true;
      }
      if (state.robberPhase && state.robberPhase.discardDeadline === undefined) {
        state.robberPhase.discardDeadline = Object.keys(state.robberPhase.discards).length > 0
          ? Date.now() + robberDiscardDuration(state) : null;
        migrated = true;
      }
      if (state.developmentChoice === undefined) {
        state.developmentChoice = null;
        migrated = true;
      }
      if (state.developmentThisTurn === undefined) {
        state.developmentThisTurn = {
          activated: state.developmentChoice !== null || (state.robberPhase !== null && state.roll?.total !== 7),
          bought: {},
          purchaseIds: [],
        };
        migrated = true;
      } else if (state.developmentThisTurn.purchaseIds === undefined) {
        state.developmentThisTurn.purchaseIds = [];
        migrated = true;
      }
      if (state.turnStartRevision === undefined) {
        state.turnStartRevision = state.revision;
        migrated = true;
      }
      if (state.robberCardsPlayed === undefined) {
        state.robberCardsPlayed = {};
        migrated = true;
      }
      if (state.awardHolders === undefined) {
        state.awardHolders = { longestRoad: null, largestArmy: null };
        migrated = true;
      }
      if (state.tradeOffers === undefined || state.lastTradeOfferRevision === undefined) {
        state.tradeOffers ??= [];
        state.lastTradeOfferRevision ??= {};
        migrated = true;
      }
      const wasWinner = state.winnerId;
      if (needsVictoryCheck) checkVictory(state, Date.now());
      const newWinner = state.winnerId && state.winnerId !== wasWinner;
      if (newWinner) state.revision += 1;
      for (const offer of state.tradeOffers) {
        if (!offer.responses) {
          const legacy = offer as typeof offer & { status?: "accepted" | "offered" };
          offer.responses = legacy.status === "accepted" && offer.toPlayerId ? { [offer.toPlayerId]: "accepted" } : {};
          delete legacy.status;
          migrated = true;
        }
        if (offer.expiresAt !== undefined) continue;
        offer.expiresAt = now + tradeResponseMs;
        migrated = true;
      }
      const activePlayerId = state.players[state.activeSeat]?.id;
      const activeOffers = state.tradeOffers.filter(({ fromPlayerId }) => fromPlayerId === activePlayerId);
      const removedOffTurnOffers = activeOffers.length !== state.tradeOffers.length;
      if (removedOffTurnOffers) {
        state.tradeOffers = activeOffers;
        if (activeOffers.length === 0 && !state.setup && !state.winnerId && this.allSeatedOnline(state)) {
          startOrResumeTurn(state, now);
        }
        migrated = true;
      }
      const needsTradePause = waitingForTrade(state) && state.deadline !== null && now < state.deadline;
      if (needsTradePause) {
        pauseTurn(state, now);
        migrated = true;
      }
      const needsRobberClock = state.robberPhase?.discardDeadline === null && state.deadline === null &&
        !state.setup && !state.winnerId && this.allSeatedOnline(state);
      if (needsRobberClock) {
        startOrResumeTurn(state, now);
        migrated = true;
      }
      if (migrated) await this.save(state);
      if (newWinner || removedOffTurnOffers || needsTradePause || needsRobberClock) this.broadcast(state);
      return state;
    }
    // Matches saved before building keep their board and seats and enter setup.
    const migrated = createMatch(state.board, defaultMatchSettings, state.seatCount);
    migrated.expiresAt = state.expiresAt;
    migrated.players = state.players;
    for (const { id } of migrated.players) migrated.hands[id] = emptyHand();
    await this.save(migrated);
    return migrated;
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
    const snapshotFor = matchSnapshotForPlayers(state, ready, serverNow, roster, effects);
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
