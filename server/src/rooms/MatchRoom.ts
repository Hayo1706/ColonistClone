import { createBoard } from "../board/createBoard";
import { findBoardLayout, getDefaultBoardLayout } from "../board/findBoardLayout";
import { createMatch, emptyHand, finishTurn, pauseTurn, resolvePendingRoll, startOrResumeTurn, waitingForTrade, type MatchState } from "../game/turns";
import { applyMatchAction, buildOptions, buildSupply } from "../game/building";
import { cardCounts, checkVictory, score, scoreBreakdown } from "../game/scoring";
import { expireRobberDiscards, robberDiscardDuration, robberStepFor, validResourceCounts } from "../game/robber";
import { cardMovementFor, tradeMovementFor, type CardEffects } from "../game/cardEffects";
import { developmentAvailabilityFor, developmentStepFor } from "../game/development";
import { resourceBank } from "../game/resourceBank";
import { expireGoldChoice, goldChoiceFor } from "../game/gold";
import { awardsForPlayers } from "../game/awards";
import { resourceTypes, startingRobberTile, visibleBoard } from "../../../shared/board";
import {
  bankTradeRate, buildKinds, defaultMatchSettings, emptyPlayerAwards, matchConfig, playableDevelopmentCards, tradeReplies,
  dryStreakThreshold, tradeResponseMs, validMatchSettings,
  type MatchAction, type MatchMessage, type MatchPlayer,
} from "../../../shared/match";

type Bindings = { CLIENT_ID: string; LOCAL_MATCHES?: string };
type Attachment = { playerId?: string; joining?: boolean; local?: boolean };
const stateKey = "match";

function nextDeadline(state: MatchState) {
  const deadline = Math.min(state.rollDeadline ?? Infinity, state.goldPhase?.deadline ?? Infinity,
    state.robberPhase?.discardDeadline ?? state.deadline ?? Infinity,
    ...state.tradeOffers.map(({ expiresAt }) => expiresAt ?? Infinity));
  return Number.isFinite(deadline) ? deadline : null;
}

function advanceExpiredDeadline(state: MatchState, now: number, ready: boolean): CardEffects | undefined {
  if (state.rollDeadline !== undefined && now >= state.rollDeadline) {
    resolvePendingRoll(state, now);
    if (!ready) pauseTurn(state, now);
    return {};
  }
  const remaining = state.tradeOffers.filter(({ expiresAt }) => expiresAt === undefined || expiresAt > now);
  const tradesExpired = remaining.length !== state.tradeOffers.length;
  if (tradesExpired) {
    state.tradeOffers = remaining;
    state.revision += 1;
  }
  const discard = expireRobberDiscards(state, now);
  if (discard) {
    startOrResumeTurn(state, now);
    return { discard };
  }
  const goldPayouts = expireGoldChoice(state, now);
  if (goldPayouts) {
    if (ready) startOrResumeTurn(state, now);
    return { goldPayouts };
  }
  if (state.deadline !== null && now >= state.deadline) {
    if (state.setup) {
      const ownerId = state.players[state.activeSeat].id;
      const effects: CardEffects = {};
      for (let i = 0; i < 2 && state.setup && !state.goldPhase; i += 1) {
        const kind = state.setup.vertex === null ? "settlement" : "road";
        const targets = buildOptions(state, ownerId, true).options[kind];
        if (!targets.length) {
          state.deadline = null;
          state.revision += 1;
          break;
        }
        const target = targets[Math.floor(Math.random() * targets.length)];
        const placed = applyMatchAction(state, ownerId, { type: "build", kind, target }, now);
        if (placed) Object.assign(effects, placed);
        if (kind === "road") break;
      }
      return effects;
    }
    return finishTurn(state, now);
  }
  if (tradesExpired) {
    if (ready) startOrResumeTurn(state, now);
    return {};
  }
}

export class MatchRoom {
  constructor(private readonly ctx: DurableObjectState, private readonly env: Bindings) {}

  fetch(request: Request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ local: new URL(request.url).pathname.startsWith("/match/local-") } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > 4096) return;
    let command: unknown;
    try { command = JSON.parse(message); } catch { return; }
    if (!command || typeof command !== "object" || !("type" in command)) return;

    const attachment = socket.deserializeAttachment() as Attachment | null;
    if (command.type === "join" && !attachment?.playerId && !attachment?.joining &&
      "token" in command && typeof command.token === "string") {
      socket.serializeAttachment({ joining: true } satisfies Attachment);
      const identity = await this.identify(command.token, attachment?.local === true).catch(() => undefined);
      if (!identity) {
        this.reject(socket, "Could not verify your match sign-in.");
        return;
      }
      await this.ctx.blockConcurrencyWhile(() => this.join(socket, identity));
      return;
    }

    if (!attachment?.playerId || !("revision" in command) || typeof command.revision !== "number" ||
        !Number.isSafeInteger(command.revision) || command.revision < 0) return;
    const { revision } = command;
    let action: MatchAction;
    if (command.type === "end" || command.type === "roll") {
      action = { type: command.type };
    } else if (command.type === "buyDevelopment") {
      const purchaseId = "purchaseId" in command ? command.purchaseId : undefined;
      if (purchaseId !== undefined && (typeof purchaseId !== "string" || !/^[\da-f-]{36}$/i.test(purchaseId))) return;
      action = { type: "buyDevelopment", purchaseId };
    } else if (command.type === "newGame" && "settings" in command) {
      if (!command.settings || typeof command.settings !== "object") return;
      const settings = { turnSeconds: defaultMatchSettings.turnSeconds, ...command.settings };
      if (!validMatchSettings(settings)) return;
      const { maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber, mapId } = settings;
      action = { type: "newGame", settings: {
        maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber, mapId, dryStreakRolls: dryStreakThreshold(settings),
      } };
    } else if (command.type === "build" && "target" in command && typeof command.target === "string" && "kind" in command) {
      const { kind } = command;
      const buildKind = buildKinds.find((candidate) => candidate === kind);
      if (!buildKind) return;
      action = { type: "build", kind: buildKind, target: command.target };
    } else if (command.type === "playDevelopment" && "card" in command) {
      const card = playableDevelopmentCards.find((candidate) => candidate === command.card);
      if (!card) return;
      action = { type: "playDevelopment", card };
    } else if (command.type === "chooseDevelopment" && "cards" in command && validResourceCounts(command.cards)) {
      action = { type: "chooseDevelopment", cards: command.cards };
    } else if (command.type === "bankTrade" && "give" in command && "receive" in command) {
      if (validResourceCounts(command.give) && validResourceCounts(command.receive)) {
        action = { type: "bankTrade", give: command.give, receive: command.receive };
      } else {
        const give = resourceTypes.find((resource) => resource === command.give);
        const receive = resourceTypes.find((resource) => resource === command.receive);
        if (!give || !receive) return;
        action = { type: "bankTrade", give: { [give]: bankTradeRate }, receive: { [receive]: 1 } };
      }
    } else if (command.type === "offerTrade" && "toPlayerId" in command && typeof command.toPlayerId === "string" &&
        "give" in command && "receive" in command && validResourceCounts(command.give) && validResourceCounts(command.receive)) {
      action = { type: "offerTrade", toPlayerId: command.toPlayerId, give: command.give, receive: command.receive };
    } else if (command.type === "replyTrade" && "offerId" in command && typeof command.offerId === "number" &&
        Number.isSafeInteger(command.offerId) && "reply" in command) {
      const reply = tradeReplies.find((candidate) => candidate === command.reply);
      if (!reply) return;
      action = { type: "replyTrade", offerId: command.offerId, reply };
    } else if (command.type === "chooseGold" && "id" in command && typeof command.id === "number" &&
        Number.isSafeInteger(command.id) && "cards" in command && validResourceCounts(command.cards)) {
      action = { type: "chooseGold", id: command.id, cards: command.cards };
    } else if (command.type === "discard" && "rollId" in command && typeof command.rollId === "number" &&
        Number.isSafeInteger(command.rollId) && "cards" in command && validResourceCounts(command.cards)) {
      action = { type: "discard", rollId: command.rollId, cards: command.cards };
    } else if (command.type === "chooseRobberVictim" && "playerId" in command && typeof command.playerId === "string") {
      action = { type: "chooseRobberVictim", playerId: command.playerId };
    } else if (command.type === "moveRobber" && "target" in command && command.target &&
        typeof command.target === "object" && "q" in command.target && "r" in command.target) {
      const { q, r } = command.target;
      if (typeof q !== "number" || typeof r !== "number" || !Number.isSafeInteger(q) || !Number.isSafeInteger(r)) return;
      action = { type: "moveRobber", target: { q, r } };
    } else {
      return;
    }
    const playerId = attachment.playerId;
    await this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.load();
      if (!state) return;
      if (action.type === "newGame") {
        if (revision !== state.revision || !state.players.some(({ id }) => id === playerId)) {
          this.send(socket, { type: "error", message: "The match changed. Try starting a new game again." });
          return;
        }
        const selectedLayout = action.settings.mapId === undefined
          ? getDefaultBoardLayout()
          : findBoardLayout(action.settings.mapId);
        if (!selectedLayout) {
          this.send(socket, { type: "error", message: "That map is unavailable." });
          return;
        }
        const next = createMatch(createBoard(selectedLayout), action.settings);
        next.revision = state.revision + 1;
        next.turnStartRevision = next.revision;
        next.players = state.players;
        for (const { id } of next.players) {
          next.hands[id] = emptyHand();
          next.lastTradeOfferRevision[id] = state.revision;
        }
        if (this.allSeatedOnline(next)) startOrResumeTurn(next, Date.now());
        await this.save(next);
        this.broadcast(next, undefined, { gameStarted: true });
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
    if (socket.readyState !== WebSocket.CLOSED && code !== 1006 && code !== 1005) socket.close(code, reason);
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
      const state = await this.load();
      if (!state || nextDeadline(state) === null) return;
      const now = Date.now();
      const expired = advanceExpiredDeadline(state, now, this.allSeatedOnline(state));
      if (!this.allSeatedOnline(state)) pauseTurn(state, now);
      await this.save(state);
      this.broadcast(state, undefined, expired);
    });
  }

  private async identify(token: string, local: boolean): Promise<MatchPlayer | undefined> {
    if (local) {
      if (this.env.LOCAL_MATCHES === "true" && /^guest:[\da-f-]{36}$/i.test(token)) {
        return { id: token, name: "" };
      }
      return;
    }
    if (!token || token.startsWith("guest:")) return;
    const response = await fetch("https://discord.com/api/v10/oauth2/@me", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return;
    const { application, user } = await response.json() as {
      application?: { id: string };
      user?: { id: string; username: string; global_name?: string; avatar?: string | null };
    };
    if (application?.id !== this.env.CLIENT_ID || !user?.id || !user.username) return;
    return { id: user.id, name: user.global_name || user.username, avatar: user.avatar ?? undefined };
  }

  private async join(socket: WebSocket, identity: MatchPlayer) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const state = await this.load() ?? createMatch(createBoard(getDefaultBoardLayout()));
    const seat = state.players.findIndex(({ id }) => id === identity.id);
    if (seat === -1) {
      if (state.players.length >= matchConfig.seatCount) {
        this.reject(socket, "Both match seats are already taken.");
        return;
      }
      state.players.push({ ...identity, name: identity.name || `Player ${state.players.length + 1}` });
    } else if (identity.name) {
      state.players[seat] = identity;
    }
    state.hands[identity.id] ??= emptyHand();

    socket.serializeAttachment({ playerId: identity.id } satisfies Attachment);
    const now = Date.now();
    const expired = advanceExpiredDeadline(state, now, this.allSeatedOnline(state));
    if (!state.winnerId && this.allSeatedOnline(state)) startOrResumeTurn(state, now);
    await this.save(state);
    this.broadcast(state, undefined, expired);
  }

  private allSeatedOnline(state: MatchState, excluded?: WebSocket) {
    const connected = new Set(this.ctx.getWebSockets()
      .filter((socket) => socket !== excluded && socket.readyState === WebSocket.OPEN)
      .map((socket) => (socket.deserializeAttachment() as Attachment | null)?.playerId));
    return state.players.length === matchConfig.seatCount && state.players.every(({ id }) => connected.has(id));
  }

  private async save(state: MatchState) {
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put(stateKey, state);
      const deadline = nextDeadline(state);
      if (deadline === null) await storage.deleteAlarm();
      else await storage.setAlarm(deadline);
    });
  }

  private async load() {
    const state = await this.ctx.storage.get<MatchState>(stateKey);
    if (!state) return;
    if (state.setup !== undefined) {
      let migrated = false;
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
      const now = Date.now();
      for (const offer of state.tradeOffers) {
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
    const migrated = createMatch(state.board);
    migrated.players = state.players;
    for (const { id } of migrated.players) migrated.hands[id] = emptyHand();
    await this.save(migrated);
    return migrated;
  }

  private broadcast(state: MatchState, excluded?: WebSocket, effects?: CardEffects) {
    const serverNow = Date.now();
    const ready = this.allSeatedOnline(state, excluded);
    const bank = resourceBank(state);
    const awards = awardsForPlayers(state);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === excluded) continue;
      const playerId = (socket.deserializeAttachment() as Attachment | null)?.playerId;
      if (playerId) this.send(socket, {
        type: "snapshot",
        board: visibleBoard(state.board),
        players: state.players.map((player) => ({
          ...player,
          ...cardCounts(state.hands[player.id]),
          points: score(state, player.id, player.id === playerId || !!state.winnerId),
          finalScore: state.winnerId ? scoreBreakdown(state, player.id, true) : undefined,
          scoreBreakdown: scoreBreakdown(state, player.id, player.id === playerId || !!state.winnerId),
          awards: awards.get(player.id) ?? emptyPlayerAwards,
        })),
        yourId: playerId,
        activePlayerId: state.players[state.activeSeat]?.id ?? null,
        turn: state.turn,
        deadline: state.deadline,
        rollDeadline: state.rollDeadline,
        tradePauseMs: state.deadline === null && waitingForTrade(state) ? state.remainingMs : undefined,
        serverNow,
        roll: state.roll,
        rollCounts: state.winnerId ? state.rollCounts : undefined,
        robber: state.robber,
        robberStep: robberStepFor(state, playerId),
        developmentStep: developmentStepFor(state, playerId, bank),
        developmentAvailability: developmentAvailabilityFor(state, playerId, serverNow, ready, bank),
        resourceBank: bank,
        tradeOffers: state.tradeOffers.filter(({ fromPlayerId, toPlayerId }) => fromPlayerId === playerId || toPlayerId === playerId),
        cardMovement: cardMovementFor(effects, playerId),
        tradeMovement: tradeMovementFor(effects?.trade, playerId),
        takeAllMovements: effects?.takeAllMovements?.filter(
          ({ fromPlayerId, toPlayerId }) => playerId === fromPlayerId || playerId === toPlayerId,
        ),
        takeTwoCards: effects?.takeTwo?.playerId === playerId ? effects.takeTwo.cards : undefined,
        goldCards: effects?.goldPayouts?.[playerId],
        dryStreak: dryStreakThreshold(state.settings) ? state.dryStreaks?.[playerId] ?? 0 : undefined,
        goldChoice: goldChoiceFor(state, playerId, bank),
        setupPayouts: effects?.setupPayouts,
        discoveryPayouts: effects?.discoveryPayouts,
        gameStarted: effects?.gameStarted,
        revision: state.revision,
        ready,
        setup: state.setup && {
          index: state.setup.index,
          total: 2 * matchConfig.seatCount,
          piece: state.setup.vertex === null ? "settlement" : "road",
        },
        buildings: state.buildings,
        roads: state.roads,
        settings: state.settings,
        winnerId: state.winnerId,
        hand: state.hands[playerId],
        supply: buildSupply(state, playerId),
        developmentCardsRemaining: state.deck.length,
        ...buildOptions(state, playerId, ready),
        buildPreview: !state.setup && state.players[state.activeSeat]?.id === playerId
          ? buildOptions(state, playerId, ready, undefined, true).options : undefined,
      });
    }
  }

  private send(socket: WebSocket, message: MatchMessage) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  private reject(socket: WebSocket, message: string) {
    this.send(socket, { type: "error", message });
    socket.close(1008, "Match sign-in failed");
  }
}
