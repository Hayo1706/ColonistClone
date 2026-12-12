import { activity, mention } from "../game/turn/activityLog";
import { verifyActivityPlayer } from "../auth/verifyActivityPlayer";
import { createRoomLobby, matchLifetimeMs, restartMatch } from "./newGame";
import { applyMatchAction } from "../game/turn/applyMatchAction";
import type { CardEffects } from "../game/cardEffects";
import { robberDiscardDuration } from "../game/robber";
import { checkVictory } from "../game/scoring/scoring";
import { restockGodHands } from "../game/resources/resourceBank";
import { advanceExpiredDeadline, createMatch, emptyHand, nextDeadline, pauseTurn, startOrResumeTurn, waitingForTrade, type MatchState } from "../game/turn/turns";
import { startingRobberTile } from "../../../shared/board";
import { defaultMatchSettings, localGodMatchPrefix, matchConfig, minTurnSeconds, tradeResponseMs, type MatchMessage, type MatchPlayer } from "../../../shared/match";
import { matchSnapshotForPlayers } from "./matchSnapshot";
import { parseMatchAction } from "./parseMatchAction";

type Bindings = { CLIENT_ID: string; DISCORD_BOT_TOKEN?: string; LOCAL_MATCHES?: string };
type Attachment =
  | { playerId: string; verifiedActivity: true }
  | { instance: string; authDeadline: number; joining?: boolean };
const stateKey = "match";
const authWindowMs = 15_000;
const maxPendingSockets = 4;
const maxRoomSockets = 2 * matchConfig.maxSeatCount + maxPendingSockets;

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
        if (!attachment || ("playerId" in attachment && !attachment.verifiedActivity)) {
          socket.close(1012, "Match sign-in required");
          return false;
        }
        return true;
      });
      const pending = openSockets.filter((socket) => !socketPlayerId(socket));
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
        return this.join(socket, identity, godMode);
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
    const playerId = attachment.playerId;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state) return;
      if (action.type === "newGame") {
        if (revision !== state.revision || !state.players.some(({ id }) => id === playerId)) {
          this.send(socket, { type: "error", message: "The match changed. Try starting a new game again." });
          return;
        }
        const seatCount = action.seatCount ?? Math.max(state.seatCount, state.players.length);
        if (seatCount < state.players.length) {
          this.send(socket, { type: "error", message: `Choose at least ${state.players.length} seats for this room.` });
          return;
        }
        const next = restartMatch(state, action.settings, seatCount);
        if (!next) {
          this.send(socket, { type: "error", message: "That map is unavailable." });
          return;
        }
        if (this.allSeatedOnline(next)) startOrResumeTurn(next, Date.now());
        await this.save(next);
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
        if (action.type === "chooseGold" && expired.goldPayouts) return;
      }
      // Discards and independent offers can arrive from the same snapshot.
      const independent = action.type === "discard" || action.type === "chooseGold" || action.type === "offerTrade" || action.type === "replyTrade";
      const purchaseInTurn = action.type === "buyDevelopment" && action.purchaseId !== undefined &&
        revision >= state.turnStartRevision;
      const validRevision = revision === state.revision || (revision < state.revision && (independent || purchaseInTurn));
      const allowed = ready || action.type === "chooseGold" || (action.type === "replyTrade" && action.reply === "decline");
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
    if (!attachment || !("playerId" in attachment) || !attachment.verifiedActivity) return;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state || this.allSeatedOnline(state, socket)) return;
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
      if (deadline === null || deadline > now) {
        await this.save(state);
        return;
      }
      const ready = this.allSeatedOnline(state);
      const expired = advanceExpiredDeadline(state, now, ready);
      if (!ready) pauseTurn(state, now);
      await this.save(state);
      this.broadcast(state, undefined, expired);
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

  private async join(socket: WebSocket, identity: MatchPlayer, godMode: boolean) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const state = await this.load() ?? createRoomLobby(godMode);
    const seat = state.players.findIndex(({ id }) => id === identity.id);
    if (seat === -1) {
      const seatLimit = state.awaitingNewGame ? matchConfig.maxSeatCount : state.seatCount;
      if (state.players.length >= seatLimit) {
        this.reject(socket, "All match seats are already taken.");
        return;
      }
      state.players.push({ ...identity, name: identity.name || `Player ${state.players.length + 1}` });
      activity(state)`${mention(identity.id)} joined the room.`;
    } else if (identity.name) {
      state.players[seat] = identity;
    }
    state.hands[identity.id] ??= emptyHand();

    this.clearSignInTimer(socket);
    socket.serializeAttachment({ playerId: identity.id, verifiedActivity: true } satisfies Attachment);
    const now = Date.now();
    const expired = advanceExpiredDeadline(state, now, this.allSeatedOnline(state));
    if (!state.winnerId && this.allSeatedOnline(state)) startOrResumeTurn(state, now);
    await this.save(state);
    this.broadcast(state, undefined, expired);
  }

  private connectedPlayerIds(excluded?: WebSocket) {
    return new Set(this.ctx.getWebSockets()
      .filter((socket) => socket !== excluded && socket.readyState === WebSocket.OPEN)
      .map(socketPlayerId)
      .filter((playerId) => playerId !== undefined));
  }

  private allSeatedOnline(state: MatchState, excluded?: WebSocket) {
    if (state.awaitingNewGame) return false;
    const connected = this.connectedPlayerIds(excluded);
    return state.players.length === state.seatCount && state.players.every(({ id }) => connected.has(id));
  }

  private async save(state: MatchState) {
    restockGodHands(state);
    const expiresAt = state.expiresAt ??= Date.now() + matchLifetimeMs;
    const deadline = Math.min(nextDeadline(state) ?? Infinity, expiresAt);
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
        if (!socketPlayerId(socket)) continue;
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
    if (state.setup !== undefined) {
      let migrated = migratedSeatCount || migratedExpiry;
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
      if (needsVictoryCheck) checkVictory(state);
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

  private broadcast(state: MatchState, excluded?: WebSocket, effects?: CardEffects) {
    const serverNow = Date.now();
    const ready = this.allSeatedOnline(state, excluded);
    const snapshotFor = matchSnapshotForPlayers(state, ready, serverNow, effects);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excluded) continue;
      const playerId = socketPlayerId(socket);
      if (playerId) this.send(socket, snapshotFor(playerId));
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
