import assert from "node:assert/strict";
import test from "node:test";
import { rollWindowMs } from "../../shared/roll";
import legacy from "./fixtures/legacy-match.json";
import worker from "../src/index";
import { matchInstanceForRequest, verifyMatchJoin } from "../src/auth/matchAdmission";
import { MatchRoom } from "../src/rooms/MatchRoom";
import { parseMatchAction } from "../src/rooms/parseMatchAction";
import { resolveDefaultGame } from "../src/game/modes/defaultGame";

// A fresh room instance on every command reads the previously persisted record.
function roomFor(initial, t) {
  t.mock.method(Date, "now", () => 1000);
  let stored = structuredClone(initial);
  let alarm;
  const deliveries = [];
  function peer(attachment) {
    return {
      readyState: WebSocket.OPEN,
      deserializeAttachment: () => attachment,
      send(data) {
        this.last = JSON.parse(data);
        deliveries.push(this.last);
        if (this.last.type === "snapshot") assert.equal(this.last.revision, stored.revision);
      },
    };
  }
  const peers = {
    a: peer({ playerId: "a", verifiedActivity: true }),
    b: peer({ playerId: "b", verifiedActivity: true }),
    viewer: peer({ spectator: true, verifiedActivity: true, identity: { id: "c", name: "Observer" } }),
  };
  const storage = {
    get: () => structuredClone(stored),
    put(key, value) { assert.equal(key, "match"); stored = structuredClone(value); },
    setAlarm(at) { alarm = at; },
    transaction(run) { return run(storage); },
  };
  const ctx = { storage, getWebSockets: () => Object.values(peers), blockConcurrencyWhile: (run) => run() };
  return {
    peers, deliveries,
    async alarmEvent() { await new MatchRoom(ctx, {}).alarm(); },
    get state() { return stored; }, get alarm() { return alarm; },
    async send(actor, action, revision = stored.revision) {
      await new MatchRoom(ctx, {}).webSocketMessage(peers[actor], JSON.stringify({ ...action, revision }));
      return peers[actor].last;
    },
  };
}

test("new game settings and legacy draft have separate normalization and revision semantics", async (t) => {
  const parse = (settings) => parseMatchAction({ type: "newGame", settings })?.settings;
  const settings = { maxCards: 7, winningPoints: 10, dryStreakBonus: true };
  const standard = { maxCards: 7, winningPoints: 10, turnSeconds: 60, expansionId: "standard", mapId: "classic", dryStreakRolls: 3 };
  assert.deepEqual(parse({ ...settings, portCityOneToOne: true }), standard);
  assert.deepEqual(parse({ ...settings, expansionId: "port-priority" }),
    { ...standard, expansionId: "port-priority", portCityOneToOne: true });
  assert.equal(parse({ ...settings, expansionId: "unknown" }), undefined);
  assert.equal(parse({ ...settings, mapId: "unknown" }), undefined);

  const room = roomFor(legacy, t);
  await room.send("a", { type: "updateGameSetup", change: { settings: { portCityOneToOne: false } } });
  assert.deepEqual(room.state.gameSetupDraft, { revision: 1, settings: { ...standard, portCityOneToOne: false } });
  assert.equal(room.state.revision, legacy.revision);
  assert.deepEqual(room.state.settings, legacy.settings);
});

test("piece limits are validated, saved in the draft, and projected per player", async (t) => {
  const limits = { maxSettlements: 7, maxCities: 6, maxRoads: 20 };
  const room = roomFor(legacy, t);
  const parse = (overrides) => parseMatchAction({
    type: "newGame", settings: { ...legacy.settings, ...limits, ...overrides },
  })?.settings;
  for (const [key, count] of Object.entries(limits)) assert.equal(parse({})[key], count);
  assert.equal(parse({ maxSettlements: -1 }), undefined);
  assert.equal(parse({ maxSettlements: 1 }), undefined);
  assert.equal(parse({ maxRoads: 1 }), undefined);
  assert.equal(parse({ maxSettlements: 2 }).maxSettlements, 2);
  assert.equal(parse({ maxRoads: 2 }).maxRoads, 2);
  assert.equal(parse({ maxCities: 0 }).maxCities, 0);
  assert.equal(parse({ maxSettlements: 20 }).maxSettlements, 20);
  assert.equal(parse({ maxCities: 16 }).maxCities, 16);
  assert.equal(parse({ maxRoads: 60 }).maxRoads, 60);
  assert.equal(parse({ maxCities: 6.5 }), undefined);
  assert.equal(parse({ maxRoads: 61 }), undefined);

  await room.send("a", { type: "updateGameSetup", change: { settings: limits } });
  const state = room.state;
  const settings = state.gameSetupDraft.settings;
  for (const [key, count] of Object.entries(limits)) assert.equal(settings[key], count);

  const project = (match) => resolveDefaultGame(match.settings).snapshotForPlayers(match, true, 1000, match.players);
  const defaults = project(state)("a").supply;
  const custom = project({ ...state, settings });
  assert.deepEqual(custom("a").supply, {
    settlement: defaults.settlement + 2, city: defaults.city + 2, road: defaults.road + 5,
  });
  assert.deepEqual(custom().supply, { settlement: 0, city: 0, road: 0 });

  const opening = {
    ...state,
    settings: { ...state.settings, maxSettlements: 2, maxCities: 0, maxRoads: 2 },
    buildings: [{ ownerId: "a", vertex: "0,-2", kind: "settlement" }, { ownerId: "a", vertex: "3,1", kind: "settlement" }],
    roads: [{ ownerId: "a", edge: "0,-2|1,-1" }, { ownerId: "a", edge: "3,1|4,2" }],
  };
  assert.deepEqual(project(opening)("a").supply, { settlement: 0, city: 0, road: 0 });
});

test("award point settings preserve defaults and apply custom values to scoring", async (t) => {
  const state = structuredClone(legacy);
  state.awardHolders = { longestRoad: "a", largestArmy: "a" };
  const room = roomFor(state, t);
  const project = (match) => resolveDefaultGame(match.settings)
    .snapshotForPlayers(match, true, 1000, match.players)("a").players.find(({ id }) => id === "a");
  assert.equal(project(state).scoreBreakdown.longestRoad, 2);
  assert.equal(project(state).scoreBreakdown.largestArmy, 2);

  const limits = { longestRoadPoints: 5, largestArmyPoints: 0 };
  await room.send("a", { type: "updateGameSetup", change: { settings: limits } });
  const settings = room.state.gameSetupDraft.settings;
  const player = project({ ...state, settings });
  assert.equal(player.scoreBreakdown.longestRoad, 5);
  assert.equal(player.scoreBreakdown.largestArmy, 0);
  assert.equal(player.points, project(state).points + 1);
  assert.equal(parseMatchAction({ type: "newGame", settings: { ...settings, largestArmyPoints: 11 } }), undefined);
});

for (const [label, settings, general, ore] of [
  ["legacy Standard", {}, [3, 1], [2, 1]],
  ["explicit Standard", { expansionId: "standard", portCityOneToOne: true }, [3, 1], [2, 1]],
  ["Port Priority default", { expansionId: "port-priority" }, [3, 2], [2, 2]],
  ["Port Priority restricted cities", { expansionId: "port-priority", portCityOneToOne: false }, [3, 2], [2, 1]],
]) {
  test(label + " projects and charges the same port rates after loading a match", async (t) => {
    const state = structuredClone(legacy);
    Object.assign(state.settings, settings);
    const room = roomFor(state, t);
    const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players);
    const base = { give: 4, receive: 1 };
    const rate = ([give, receive]) => ({ give, receive });
    assert.deepEqual(view("a").bankTradeRates.ore, [base, rate(general), rate(ore)]);
    assert.deepEqual(view("a").bankTradeRates.grain, [base, rate(general)]);
    const upgrades = general[1] === 2 ? [{ q: -1, r: 0, rate: rate(general) }] : [];
    if (ore[1] === 2) upgrades.push({ q: 1, r: -1, rate: rate(ore) });
    assert.deepEqual(view("a").portUpgrades, upgrades.length ? upgrades : undefined);
    for (const other of [view("b"), view()]) {
      assert.deepEqual(other.bankTradeRates.ore, [base]);
      assert.equal(other.portUpgrades, undefined);
      assert.equal(other.players[0].scoreBreakdown.freePoints, 0);
      assert.deepEqual(other.board.tiles[2], { q: 2, r: 0, fogged: true, terrain: "desert" });
    }
    const trade = { type: "bankTrade", give: { ore: ore[0] }, receive: { brick: ore[1] } };
    assert.equal((await room.send("b", trade)).type, "error");
    if (ore[0] === 2) assert.equal((await room.send("a", { ...trade, give: { ore: 1 } })).type, "error");
    assert.deepEqual(room.state, state);
    const result = await room.send("a", trade);
    assert.equal(result.type, "snapshot");
    assert.equal(room.state.revision, state.revision + 1);
    assert.deepEqual(result.hand.resources, { ore: 6 - ore[0], brick: ore[1], grain: 3, wool: 3 });
    assert.deepEqual(result.tradeMovement.give, trade.give);
    assert.deepEqual(room.peers.b.last.hand, state.hands.b);
    assert.deepEqual(room.peers.viewer.last.hand, { resources: {}, development: {} });
    assert.equal(room.peers.viewer.last.tradeMovement, undefined);
    assert.equal(room.peers.b.last.tradeMovement, undefined);
    assert.equal(room.alarm, state.deadline);
    assert.deepEqual(room.state.settings, state.settings);
    assert.deepEqual(room.state.board, state.board);
    const saved = structuredClone(room.state);
    assert.equal((await room.send("a", trade, state.revision)).type, "error");
    assert.deepEqual(room.state, saved);
  });
}

for (const [expansionId, index, required, source] of [
  ["standard", 0, 0, undefined], ["port-priority", 0, 1, "portPriority"],
  ["standard", 3, 1, undefined], ["port-priority", 3, 2, "portAndGold"],
]) {
  test(expansionId + " setup settlement at a gold port, placement " + index, async (t) => {
    const state = structuredClone(legacy);
    state.settings.expansionId = expansionId;
    state.buildings = [];
    state.setup = { index, vertex: null };
    const room = roomFor(state, t);
    const placed = await room.send("a", { type: "build", kind: "settlement", target: "0,-2" });
    assert.equal(placed.type, "snapshot");
    assert.equal(placed.resourceChoice?.required ?? 0, required);
    assert.equal(placed.resourceChoice?.source, source);
    if (!required) return;
    assert.equal(room.alarm, 31000);
    assert.equal(room.peers.b.last.resourceChoice.required, 0);
    assert.equal(room.peers.viewer.last.resourceChoice, undefined);
    const choice = { type: "chooseResources", id: placed.resourceChoice.id, cards: { brick: required } };
    const result = await room.send("a", choice);
    assert.equal(result.hand.resources.brick, required);
    assert.deepEqual(result.resourceChoiceCards, choice.cards);
    assert.equal(room.peers.b.last.resourceChoiceCards, undefined);
    const saved = structuredClone(room.state);
    assert.equal((await room.send("a", choice, placed.revision)).type, "error");
    assert.deepEqual(room.state, saved);
  });
}

for (const expansionId of ["standard", "port-priority"]) {
  test(expansionId + " uses its port reward when a setup deadline places a settlement", async (t) => {
    const state = structuredClone(legacy);
    state.settings.expansionId = expansionId;
    state.buildings = [];
    state.setup = { index: 0, vertex: null };
    state.deadline = 1000;
    const project = resolveDefaultGame(state.settings).snapshotForPlayers;
    const targets = project(state, true, 999, state.players)("a").options.settlement;
    const index = targets.indexOf("0,-2");
    assert.ok(index >= 0);
    t.mock.method(Math, "random", () => (index + 0.5) / targets.length);

    const room = roomFor(state, t);
    await room.alarmEvent();
    assert.ok(room.state.buildings.some(({ vertex, ownerId }) => vertex === "0,-2" && ownerId === "a"));
    assert.equal(room.peers.a.last.resourceChoice?.required ?? 0, expansionId === "port-priority" ? 1 : 0);
  });
}

test("a purchase retry after reloading the saved match cannot draw a second card", async (t) => {
  const room = roomFor(legacy, t);
  t.mock.method(Math, "random", () => 0);
  const purchase = { type: "buyDevelopment", purchaseId: "12345678-1234-1234-1234-123456789abc" };
  const result = await room.send("a", purchase);
  assert.deepEqual(result.cardMovement, { type: "purchase", card: "guard" });
  assert.equal(room.peers.b.last.cardMovement, undefined);
  assert.equal(room.peers.viewer.last.cardMovement, undefined);
  const saved = structuredClone(room.state);
  assert.deepEqual(saved.developmentThisTurn.purchaseIds, [purchase.purchaseId]);
  assert.equal((await room.send("a", purchase, legacy.revision)).type, "error");
  assert.deepEqual(room.state, saved);
});

for (const expansionId of ["standard", "port-priority"]) {
  test(expansionId + " builds and upgrades an ordinary port during play", async (t) => {
    const state = structuredClone(legacy);
    state.settings.expansionId = expansionId;
    state.buildings = [];
    state.roads = [{ ownerId: "a", edge: "0,-2|1,-1" }];
    state.hands.a.resources = { lumber: 4, wool: 2, grain: 4, brick: 4, ore: 5 };
    const room = roomFor(state, t);
    const placed = await room.send("a", { type: "build", kind: "settlement", target: "0,-2" });
    assert.equal(placed.type, "snapshot");
    assert.deepEqual(placed.bankTradeRates.lumber, [{ give: 4, receive: 1 }, { give: 3, receive: 1 }]);
    if (expansionId === "port-priority") {
      assert.equal(placed.resourceChoice.required, 1);
      assert.equal(placed.resourceChoice.source, "portPriority");
      await room.send("a", { type: "chooseResources", id: placed.resourceChoice.id, cards: { wool: 1 } });
    } else {
      assert.equal(placed.resourceChoice, undefined);
    }
    const upgraded = await room.send("a", { type: "build", kind: "city", target: "0,-2" });
    const quantity = expansionId === "port-priority" ? 2 : 1;
    assert.deepEqual(upgraded.bankTradeRates.lumber, [{ give: 4, receive: 1 }, { give: 3, receive: quantity }]);
    const traded = await room.send("a", { type: "bankTrade", give: { lumber: 3 }, receive: { grain: quantity } });
    assert.equal(traded.type, "snapshot");
    assert.equal(traded.hand.resources.lumber, 0);
    assert.equal(traded.hand.resources.grain, upgraded.hand.resources.grain + quantity);
  });
}

test("parser keeps the legacy resource-choice alias and rejects malformed gameplay", () => {
  assert.deepEqual(parseMatchAction({ type: "chooseGold", id: 12, cards: { brick: 1 } }),
    { type: "chooseResources", id: 12, cards: { brick: 1 } });
  for (const command of [{ type: "build", kind: "boat", target: "x" }, { type: "discard", cards: {} },
    { type: "moveRobber", target: { q: 0.5, r: 0 } }, { type: "unknown" }]) {
    assert.equal(parseMatchAction(command), undefined);
  }
});

test("independent offers accept an older revision once, with a per-player watermark", async (t) => {
  const room = roomFor(legacy, t);
  const offer = { type: "offerTrade", give: { ore: 1 }, receive: { brick: 1 } };
  assert.equal((await room.send("a", offer, 11)).type, "snapshot");
  const saved = structuredClone(room.state);
  assert.equal((await room.send("a", offer, 11)).type, "error");
  assert.deepEqual(room.state, saved);
  assert.equal((await room.send("b", { type: "replyTrade", offerId: saved.tradeOffers[0].id, reply: "accept" }, 12)).type, "snapshot");
});

test("identified purchases accept distinct retries from the same turn and reject older turns", async (t) => {
  const room = roomFor(legacy, t);
  t.mock.method(Math, "random", () => 0);
  const buy = (suffix) => ({ type: "buyDevelopment", purchaseId: "12345678-1234-1234-1234-123456789ab" + suffix });
  assert.equal((await room.send("a", buy("1"), 11)).type, "snapshot");
  assert.equal((await room.send("a", buy("2"), 11)).type, "snapshot");
  const saved = structuredClone(room.state);
  assert.equal((await room.send("a", buy("3"), 9)).type, "error");
  assert.deepEqual(room.state, saved);
});

for (const kind of ["roll", "discard", "chooseGold"]) {
  test("an expired " + kind + " is saved and delivered before the arriving retry is consumed", async (t) => {
    const state = structuredClone(legacy);
    let command;
    if (kind === "roll") {
      state.deadline = null;
      state.rollDeadline = 900;
      state.roll = null;
      command = { type: "roll" };
    } else if (kind === "discard") {
      state.robberPhase = { rollId: 11, discards: { a: 2 }, discardDeadline: 900 };
      command = { type: "discard", rollId: 11, cards: { ore: 2 } };
    } else {
      state.deadline = null;
      state.resourceChoicePhase = { id: 11, deadline: 900, claims: { a: 1 } };
      command = { type: kind, id: 11, cards: { brick: 1 } };
    }
    const room = roomFor(state, t);
    t.mock.method(Math, "random", () => 0);
    assert.equal((await room.send("a", command)).type, "snapshot");
    assert.equal(room.state.revision, state.revision + 1);
    assert.equal(room.deliveries.filter(m => m.type === "error").length, 0);
    assert.equal(room.deliveries.length, 3);
    assert.equal(room.state.rollDeadline, undefined);
  });
}

test("a timeout commits before rejection of the old seat's arriving action", async (t) => {
  const state = structuredClone(legacy);
  state.deadline = 900;
  const room = roomFor(state, t);
  assert.equal((await room.send("a", { type: "end" })).type, "error");
  assert.equal(room.state.activeSeat, 1);
  assert.equal(room.state.turn, 6);
  assert.deepEqual(room.deliveries.map(m => m.type), ["snapshot", "snapshot", "snapshot", "error"]);
});

test("while a seat is offline, decline and resource choice retain their exceptions", async (t) => {
  const state = structuredClone(legacy);
  state.tradeOffers = [{ id: 11, fromPlayerId: "b", give: { brick: 1 }, receive: { ore: 1 }, responses: {}, expiresAt: 2000 }];
  const room = roomFor(state, t);
  room.peers.b.readyState = WebSocket.CLOSED;
  assert.equal((await room.send("a", { type: "replyTrade", offerId: 11, reply: "accept" })).type, "error");
  assert.equal((await room.send("a", { type: "replyTrade", offerId: 11, reply: "decline" })).type, "snapshot");
  const choiceState = structuredClone(state);
  choiceState.deadline = null;
  choiceState.resourceChoicePhase = { id: 11, deadline: 2000, claims: { a: 1 } };
  const choiceRoom = roomFor(choiceState, t);
  choiceRoom.peers.b.readyState = WebSocket.CLOSED;
  assert.equal((await choiceRoom.send("a", { type: "chooseGold", id: 11, cards: { brick: 1 } })).type, "snapshot");
});

test("spectators cannot submit commands and idle alarms retain the match expiry", async (t) => {
  const state = structuredClone(legacy);
  state.deadline = null;
  const room = roomFor(state, t);
  await room.send("viewer", { type: "end" });
  assert.deepEqual(room.state, state);
  assert.equal(room.deliveries.length, 0);
  await room.alarmEvent();
  assert.equal(room.alarm, state.expiresAt);
  assert.deepEqual(room.state, state);
});

for (const dueRoll of [false, true]) {
  test("alarm " + (dueRoll ? "resolves a due deadline before a bot" : "applies a scheduled bot roll"), async (t) => {
    const state = structuredClone(legacy);
    const botId = "playtest-bot-1";
    state.players[0].id = botId;
    state.hands[botId] = state.hands.a;
    delete state.hands.a;
    state.buildings.forEach(building => { building.ownerId = botId; });
    state.deadline = null;
    state.roll = null;
    state.rollDeadline = dueRoll ? 900 : 2000;
    state.pendingBotAction = { playerId: botId, type: "roll", at: 800 };
    const room = roomFor(state, t);
    room.peers.a.deserializeAttachment = () => ({ playerId: botId, verifiedActivity: true });
    t.mock.method(Math, "random", () => 0);
    await room.alarmEvent();
    assert.equal(room.state.revision, state.revision + 1);
    assert.deepEqual(room.state.roll.dice, [1, 1]);
    assert.equal(room.state.rollDeadline, undefined);
    assert.equal(room.deliveries.filter(m => m.type === "snapshot").length, 3);
    assert.ok(room.alarm <= room.state.deadline);
    assert.equal(room.state.pendingBotAction?.playerId, botId);
  });
}

test("alarm pauses an expired turn when a seat is offline", async (t) => {
  const state = structuredClone(legacy);
  state.deadline = 900;
  const room = roomFor(state, t);
  room.peers.b.readyState = WebSocket.CLOSED;
  await room.alarmEvent();
  assert.equal(room.state.activeSeat, 1);
  assert.equal(room.state.deadline, null);
  assert.equal(room.state.rollDeadline, 1000 + rollWindowMs);
  assert.equal(room.alarm, 1000 + rollWindowMs);
  assert.equal(room.peers.a.last.ready, false);
});

test("two discards from the same revision each apply once", async (t) => {
  const state = structuredClone(legacy);
  state.robberPhase = { rollId: 11, discards: { a: 2, b: 1 }, discardDeadline: 2000 };
  const room = roomFor(state, t);
  const a = { type: "discard", rollId: 11, cards: { ore: 2 } };
  const b = { type: "discard", rollId: 11, cards: { brick: 1 } };
  assert.equal((await room.send("a", a, 12)).type, "snapshot");
  assert.equal((await room.send("b", b, 12)).type, "snapshot");
  assert.equal(room.state.hands.a.resources.ore, 4);
  assert.equal(room.state.hands.b.resources.brick, 1);
  assert.equal(room.state.revision, 14);
  const saved = structuredClone(room.state);
  assert.equal((await room.send("a", a, 12)).type, "error");
  assert.deepEqual(room.state, saved);
});

for (const seatCount of [2, 8]) {
  test("normal turns rotate through " + seatCount + " seats and return to the first", (t) => {
    const state = structuredClone(legacy);
    state.players = Array.from({ length: seatCount }, (_, index) => ({ id: "p" + index, name: "Seat " + index }));
    state.seatCount = seatCount;
    state.settings.dryStreakRolls = 0;
    state.hands = Object.fromEntries(state.players.map(({ id }) => [id, { resources: {}, development: {} }]));
    state.buildings = [];
    t.mock.method(Math, "random", () => 0);
    const game = resolveDefaultGame(state.settings).lifecycle;
    assert.equal(game.isReady(state, new Set(state.players.map(({ id }) => id))), true);
    for (let index = 0; index < seatCount; index++) {
      assert.equal(state.activeSeat, index);
      assert.ok(game.applyAction(state, state.players[index].id, { type: "end" }, 1000, state.revision, true));
      const next = (index + 1) % seatCount;
      assert.equal(state.activeSeat, next);
      assert.ok(game.applyAction(state, state.players[next].id, { type: "roll" }, 1000, state.revision, true));
      assert.deepEqual(state.roll.dice, [1, 1]);
    }
    assert.equal(state.activeSeat, 0);
    assert.equal(state.turn, legacy.turn + seatCount);
  });
}

test("default game projection keeps targeted offers and private effects scoped to their recipients", () => {
  const state = structuredClone(legacy);
  state.players.push({ id: "c", name: "Observer in game" });
  state.seatCount = state.players.length;
  state.hands.c = { resources: {}, development: {} };
  const offer = { id: 11, fromPlayerId: "a", toPlayerId: "b", give: { ore: 1 },
    receive: { brick: 1 }, responses: {}, expiresAt: 2000 };
  state.tradeOffers = [offer];
  const theft = { fromPlayerId: "b", toPlayerId: "a", resource: "brick" };
  const transfer = { ...theft, count: 1 };
  const effects = {
    theft, takeAllMovements: [transfer],
    trade: { playerId: "a", otherPlayerId: "b", give: offer.give, receive: offer.receive },
    takeTwo: { playerId: "a", cards: { wool: 2 } }, resourceChoicePayouts: { b: { grain: 1 } },
  };
  const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players, effects);
  const actor = view("a");
  const opponent = view("b");
  assert.deepEqual(actor.hand, state.hands.a);
  assert.deepEqual(opponent.hand, state.hands.b);
  for (const recipient of [actor, opponent]) {
    assert.deepEqual(recipient.tradeOffers, [offer]);
    assert.deepEqual(recipient.cardMovement, { type: "theft", ...theft });
    assert.deepEqual(recipient.takeAllMovements, [transfer]);
    assert.equal(recipient.tradeMovement.type, "trade");
  }
  assert.deepEqual(actor.takeTwoCards, { wool: 2 });
  assert.equal(opponent.takeTwoCards, undefined);
  assert.equal(actor.resourceChoiceCards, undefined);
  assert.deepEqual(opponent.resourceChoiceCards, { grain: 1 });
  for (const recipient of [view("c"), view()]) {
    assert.deepEqual(recipient.hand, { resources: {}, development: {} });
    assert.equal(recipient.players[0].scoreBreakdown.freePoints, 0);
    assert.deepEqual(recipient.board.tiles[2], { q: 2, r: 0, fogged: true, terrain: "desert" });
    assert.deepEqual(recipient.tradeOffers, []);
    assert.deepEqual(recipient.tradeReplyTargets, {});
    assert.deepEqual(recipient.cardMovement, { type: "theft", fromPlayerId: "b", toPlayerId: "a", resource: undefined });
    assert.equal(recipient.tradeMovement, undefined);
    assert.deepEqual(recipient.takeAllMovements, recipient.spectator ? undefined : []);
    assert.equal(recipient.takeTwoCards, undefined);
    assert.equal(recipient.resourceChoiceCards, undefined);
  }
  assert.deepEqual(view().allowedActions, {});
});

test("roll, free builds, and purchases are projected separately from placement previews", () => {
  const state = structuredClone(legacy);
  const game = resolveDefaultGame(state.settings);
  const view = (now = 1000, ready = true) => game.snapshotForPlayers(state, ready, now, state.players);
  state.deadline = null;
  state.rollDeadline = 2000;
  assert.equal(view()("a").allowedActions.roll, true);
  assert.equal(view()("b").allowedActions.roll, undefined);
  assert.equal(view()().allowedActions.roll, undefined);
  assert.equal(view(2000)("a").allowedActions.roll, undefined);
  assert.equal(view(1000, false)("a").allowedActions.roll, undefined);

  state.deadline = 4000;
  delete state.rollDeadline;
  assert.equal(view()("a").allowedActions.buyDevelopment, true);
  assert.equal(view()("b").allowedActions.buyDevelopment, undefined);

  state.hands.a.resources = {};
  const normal = view()("a");
  assert.equal(normal.allowedActions.build, undefined);
  assert.equal(normal.allowedActions.buyDevelopment, undefined);
  assert.deepEqual(normal.options.road, []);
  assert.ok(normal.buildPreview.road.length > 0);

  state.roadBuildingRemaining = 1;
  const freeRoad = view()("a");
  assert.equal(freeRoad.allowedActions.build, true);
  assert.deepEqual(freeRoad.options.road, normal.buildPreview.road);
  assert.equal(freeRoad.allowedActions.buyDevelopment, undefined);

  delete state.roadBuildingRemaining;
  state.setup = { index: 0, vertex: null };
  state.buildings = [];
  const setup = view()("a");
  assert.equal(setup.allowedActions.build, true);
  assert.ok(setup.options.settlement.length > 0);
  assert.equal(setup.buildPreview, undefined);
  assert.equal(setup.allowedActions.buyDevelopment, undefined);
});

test("room lookup preserves instance keys and gates local browser rooms", async () => {
  const keys = [];
  const MATCHES = {
    idFromName(instance) { keys.push(instance); return instance; },
    get: (instance) => ({ fetch: () => new Response(instance) }),
  };
  const env = { MATCHES, LOCAL_DEV: "true" };
  assert.equal(await (await worker.request("/match/activity_123", {}, env)).text(), "activity_123");
  assert.equal((await worker.request("/match/local-test", {}, env)).status, 404);
  assert.equal((await worker.request("/match/bad%20instance", {}, env)).status, 404);
  const local = { ...env, LOCAL_MATCHES: "true" };
  assert.equal(await (await worker.request("/match/local-god~bots~test", {}, local)).text(), "local-god~bots~test");
  const encoded = new Request("https://worker.test/match/local%2Dtest");
  assert.equal(matchInstanceForRequest(encoded, local), "local-test");
  assert.equal(await (await worker.request(encoded, {}, local)).text(), "local-test");
  assert.deepEqual(keys, ["activity_123", "local-god~bots~test", "local-test"]);
});

test("local admission keeps guest identity and flags behind LOCAL_MATCHES", async (t) => {
  const env = { CLIENT_ID: "app", DISCORD_BOT_TOKEN: "bot-secret", LOCAL_DEV: "true" };
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Local joins must not call Discord"); });
  const guest = "guest:12345678-1234-1234-1234-123456789abc";
  assert.equal(await verifyMatchJoin(env, "local-test", guest), undefined);
  const local = { ...env, LOCAL_MATCHES: "true" };
  assert.equal(await verifyMatchJoin(local, "local-god~test", "discord-token"), undefined);
  for (const [instance, godMode, playtestBots] of [
    ["local-test", false, false],
    ["local-god~test", true, false],
    ["local-bots~test", false, true],
    ["local-god~bots~test", true, true],
  ]) {
    assert.deepEqual(await verifyMatchJoin(local, instance, guest), {
      identity: { id: guest, name: "" }, godMode, playtestBots,
    });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("Discord admission verifies the OAuth application and the requested Activity membership", async (t) => {
  const env = { CLIENT_ID: "app", DISCORD_BOT_TOKEN: "bot-secret", LOCAL_MATCHES: "true" };
  const instance = "activity_123";
  let tokenApplication = "app";
  let activity = { application_id: "app", instance_id: instance, users: ["player"] };
  const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "https://discord.com/api/v10/oauth2/@me") {
      assert.equal(init.headers.Authorization, "Bearer player-token");
      return Response.json({ application: { id: tokenApplication },
        user: { id: "player", username: "Account", global_name: "Display Name", avatar: "avatar" } });
    }
    assert.equal(url, "https://discord.com/api/v10/applications/app/activity-instances/" + instance);
    assert.equal(init.headers.Authorization, "Bot bot-secret");
    return Response.json(activity);
  });
  assert.deepEqual(await verifyMatchJoin(env, instance, "player-token"), {
    identity: { id: "player", name: "Display Name", avatar: "avatar" }, godMode: false, playtestBots: false,
  });
  activity = { ...activity, users: [] };
  assert.equal(await verifyMatchJoin(env, instance, "player-token"), undefined);
  activity = { ...activity, users: ["player"], instance_id: "different_activity" };
  assert.equal(await verifyMatchJoin(env, instance, "player-token"), undefined);
  activity = { ...activity, instance_id: instance, application_id: "different_app" };
  assert.equal(await verifyMatchJoin(env, instance, "player-token"), undefined);
  const previousCalls = fetch.mock.callCount();
  tokenApplication = "different_app";
  assert.equal(await verifyMatchJoin(env, instance, "player-token"), undefined);
  assert.equal(fetch.mock.callCount(), previousCalls + 1);
});
