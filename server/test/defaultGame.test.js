import { expansions } from "../../shared/expansions";
import { startCheatDraft, buildingSiteAllowed } from "../src/game/cheatMode";
import { boardGraph, tileVertices } from "../../shared/boardGraph";
import { createBoard } from "../src/board/createBoard";
import { getDefaultBoardLayout } from "../src/board/findBoardLayout";
import assert from "node:assert/strict";
import test from "node:test";
import { rollWindowMs } from "../../shared/roll";
import savedMatch from "./fixtures/match.json";
import worker from "../src/index";
import { matchInstanceForRequest, verifyMatchJoin } from "../src/auth/matchAdmission";
import { MatchRoom } from "../src/rooms/MatchRoom";
import { parseMatchAction } from "../src/rooms/parseMatchAction";
import { recordCardEffects } from "../src/game/turn/activityLog";
import { rulesForPlayer } from "../src/game/playerRules";
import { consumeEffect } from "../src/game/playerEffects";
import { productionPayouts } from "../src/game/resources/production";
import { goldRollClaims } from "../src/game/resources/gold";
import { createDryStreak } from "../src/game/resources/dryStreak";
import { resolveDefaultGame } from "../src/game/modes/defaultGame";
import { randomTesting } from "../src/game/random";
import { createRoomLobby, restartMatch } from "../src/rooms/newGame";
import { defaultMatchSettings } from "../../shared/match";

// Script the match's random stream for one test.
function mockRandom(t, source) {
  randomTesting.source = source;
  t.after(() => { delete randomTesting.source; });
}

// Workers provide WebSocket globally; Node only does from version 22. The room reads its ready-state constants.
globalThis.WebSocket ??= { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };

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

test("new game settings and a setup draft have separate normalization and revision semantics", async (t) => {
  const parse = (settings) => parseMatchAction({ type: "newGame", settings })?.settings;
  const settings = { maxCards: 7, winningPoints: 10, turnSeconds: 60, dryStreakRolls: 3 };
  const standard = { maxCards: 7, winningPoints: 10, turnSeconds: 60, expansionId: "standard", mapId: "classic", dryStreakRolls: 3 };
  assert.deepEqual(parse({ ...settings, portCityOneToOne: true }), standard);
  const ports = { ...standard, portPriority: true, portCityOneToOne: true };
  assert.deepEqual(parse({ ...settings, portPriority: true }), ports);
  // Port Priority goes with every map of every mode.
  assert.deepEqual(parse({ ...settings, portPriority: true, mapId: "timber-lake" }), { ...ports, mapId: "timber-lake" });
  assert.deepEqual(parse({ ...settings, portPriority: true, expansionId: "seafarers", mapId: "five-isles" }),
    { ...ports, expansionId: "seafarers", mapId: "five-isles" });
  assert.deepEqual(parse({ ...settings, portPriority: false }), standard);
  assert.equal(parse({ ...settings, portPriority: "yes" }), undefined);
  assert.equal(parse({ ...settings, expansionId: "unknown" }), undefined);
  assert.equal(parse({ ...settings, mapId: "unknown" }), undefined);

  const room = roomFor(savedMatch, t);
  await room.send("a", { type: "updateGameSetup", change: { settings: { portCityOneToOne: false } } });
  assert.deepEqual(room.state.gameSetupDraft, { revision: 1, settings: { ...standard, portCityOneToOne: false } });
  assert.equal(room.state.revision, savedMatch.revision);
  assert.deepEqual(room.state.settings, savedMatch.settings);

  // A draft keeps the addition through other changes, and can switch it off.
  const portsRoom = roomFor({ ...structuredClone(savedMatch), gameSetupDraft: { revision: 1, settings: { ...ports, mapId: "twin-peaks" } } }, t);
  await portsRoom.send("a", { type: "updateGameSetup", change: { settings: { winningPoints: 12 } } });
  assert.equal(portsRoom.state.gameSetupDraft.settings.expansionId, "standard");
  assert.equal(portsRoom.state.gameSetupDraft.settings.portPriority, true);
  await portsRoom.send("a", { type: "updateGameSetup", change: { settings: { portPriority: false } } });
  assert.equal(portsRoom.state.gameSetupDraft.settings.portPriority, undefined);
  assert.equal(portsRoom.state.gameSetupDraft.settings.mapId, "twin-peaks");
});

test("applying any preset replaces the setup settings and drops previously enabled additions", async t => {
  const state = structuredClone(savedMatch);
  const enabledCheats = ["deepPockets", "surpriseSettlement", "quietCity"];
  state.settings.cheatMode = true;
  state.settings.enabledCheats = enabledCheats;
  state.gameSetupDraft = { seatCount: 2, seatLineup: ["a", "b"] };
  const room = roomFor(state, t);
  const update = change => room.send("a", { type: "updateGameSetup", change });

  for (const [expansionId, { presets }] of Object.entries(expansions)) {
    for (const { settings } of presets) {
      await update({ settings: { cheatMode: true, enabledCheats, dryStreakRolls: 9 } });
      assert.equal(room.state.gameSetupDraft.settings.cheatMode, true);
      await update({ settings: { ...settings, expansionId }, replaceSettings: true });
      const draft = room.state.gameSetupDraft;
      assert.equal(draft.settings.cheatMode, undefined);
      assert.equal(draft.settings.enabledCheats, undefined);
      assert.equal(draft.settings.dryStreakRolls, 0);
      assert.equal(draft.settings.mapId, settings.mapId);
      assert.equal(draft.settings.expansionId, expansionId);
      assert.deepEqual(draft.seatLineup, ["a", "b"]);
    }
  }

  assert.equal(parseMatchAction({ type: "updateGameSetup",
    change: { settings: { cheatMode: true }, replaceSettings: true } }), undefined);
  assert.deepEqual(room.state.settings, state.settings);
});

test("piece limits are validated, saved in the draft, and projected per player", async (t) => {
  const limits = { maxSettlements: 7, maxCities: 6, maxRoads: 20 };
  const room = roomFor(savedMatch, t);
  const parse = (overrides) => parseMatchAction({
    type: "newGame", settings: { ...savedMatch.settings, ...limits, ...overrides },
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
    settlement: defaults.settlement + 2, city: defaults.city + 2, castle: 0, road: defaults.road + 5, ship: 0,
  });
  assert.deepEqual(custom().supply, { settlement: 0, city: 0, castle: 0, road: 0, ship: 0 });

  const opening = {
    ...state,
    settings: { ...state.settings, maxSettlements: 2, maxCities: 0, maxRoads: 2 },
    buildings: [{ ownerId: "a", vertex: "0,-2", kind: "settlement" }, { ownerId: "a", vertex: "3,1", kind: "settlement" }],
    roads: [{ ownerId: "a", edge: "0,-2|1,-1" }, { ownerId: "a", edge: "3,1|4,2" }],
  };
  assert.deepEqual(project(opening)("a").supply, { settlement: 0, city: 0, castle: 0, road: 0, ship: 0 });
});

test("award point settings preserve defaults and apply custom values to scoring", async (t) => {
  const state = structuredClone(savedMatch);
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
  ["default Standard", {}, [3, 1], [2, 1]],
  ["explicit Standard", { expansionId: "standard", portCityOneToOne: true }, [3, 1], [2, 1]],
  ["Port Priority addition", { portPriority: true }, [3, 2], [2, 2]],
  ["Port Priority with Seafarers", { expansionId: "seafarers", portPriority: true }, [3, 2], [2, 2]],
  ["Port Priority restricted cities", { portPriority: true, portCityOneToOne: false }, [3, 2], [2, 1]],
]) {
  test(label + " projects and charges the same port rates after loading a match", async (t) => {
    const state = structuredClone(savedMatch);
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

for (const [portPriority, index, required, source] of [
  [false, 0, 0, undefined], [true, 0, 1, "portPriority"],
  [false, 3, 1, undefined], [true, 3, 2, "portAndGold"],
]) {
  test((portPriority ? "Port Priority" : "Standard") + " setup settlement at a gold port, placement " + index, async (t) => {
    const state = structuredClone(savedMatch);
    state.settings.portPriority = portPriority;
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

for (const portPriority of [false, true]) {
  test((portPriority ? "Port Priority" : "Standard") + " uses its port reward when a setup deadline places a settlement", async (t) => {
    const state = structuredClone(savedMatch);
    state.settings.portPriority = portPriority;
    state.buildings = [];
    state.setup = { index: 0, vertex: null };
    state.deadline = 1000;
    const project = resolveDefaultGame(state.settings).snapshotForPlayers;
    const targets = project(state, true, 999, state.players)("a").options.settlement;
    const index = targets.indexOf("0,-2");
    assert.ok(index >= 0);
    mockRandom(t, () => (index + 0.5) / targets.length);

    const room = roomFor(state, t);
    await room.alarmEvent();
    assert.ok(room.state.buildings.some(({ vertex, ownerId }) => vertex === "0,-2" && ownerId === "a"));
    assert.equal(room.peers.a.last.resourceChoice?.required ?? 0, portPriority ? 1 : 0);
  });
}

test("Road Building spends a free placement only after accepting the target", async (t) => {
  const state = structuredClone(savedMatch);
  state.hands.a.resources = {};
  state.hands.a.development.roadCrew = 1;
  const room = roomFor(state, t);
  const started = await room.send("a", { type: "playDevelopment", card: "roadCrew" });
  assert.equal(room.state.roadBuildingRemaining, 2);
  assert.equal(started.buildCosts, undefined);
  const first = { type: "build", kind: "road", target: started.options.road[0] };
  const saved = structuredClone(room.state);
  assert.equal((await room.send("b", first)).type, "error");
  assert.equal((await room.send("a", { ...first, target: "invalid" })).type, "error");
  assert.deepEqual(room.state, saved);
  const placed = await room.send("a", first);
  assert.equal(room.state.roadBuildingRemaining, 1);
  assert.equal((await room.send("a", first, started.revision)).type, "error");
  assert.equal(room.state.roadBuildingRemaining, 1);
  const done = await room.send("a", { ...first, target: placed.options.road[0] });
  assert.equal(done.type, "snapshot");
  assert.equal(room.state.roadBuildingRemaining, undefined);
  assert.equal(room.state.playerEffects, undefined);
  assert.deepEqual(room.state.hands.a.resources, {});
  assert.equal(room.state.roads.length, 2);
});

test("city upgrades still require an owned settlement and use the pre-build price", async (t) => {
  const state = structuredClone(savedMatch);
  state.buildings = [{ ownerId: "a", vertex: "0,-2", kind: "settlement" },
    { ownerId: "b", vertex: "2,-2", kind: "settlement" }];
  state.roads = [{ ownerId: "a", edge: "3,1|4,2" }];
  const room = roomFor(state, t);
  const upgrade = { type: "build", kind: "city" };
  for (const target of ["2,-2", "3,1"]) {
    assert.equal((await room.send("a", { ...upgrade, target })).type, "error");
    assert.deepEqual(room.state, state);
  }
  const built = await room.send("a", { ...upgrade, target: "0,-2" });
  assert.deepEqual(built.hand.resources, { ore: 3, wool: 3, grain: 1 });
  assert.equal(room.state.buildings[0].kind, "city");
});

test("production uses the same building yield for gold and ordinary resources", () => {
  const state = structuredClone(savedMatch);
  state.buildings = [{ ownerId: "a", vertex: "0,-2", kind: "city" },
    { ownerId: "b", vertex: "0,2", kind: "settlement" }];
  state.robber = null;
  assert.deepEqual(goldRollClaims(state, 6), { a: 2, b: 1 });
  state.board.tiles[0].terrain = "brick";
  const payouts = productionPayouts(state, 6);
  assert.deepEqual(Object.fromEntries(payouts.map(p => [p.playerId, p.count])), { a: 2, b: 1 });
});

for (const expired of [false, true]) {
  test("private effect limits survive reload and advance on " + (expired ? "timeout" : "end turn"), async (t) => {
    const state = structuredClone(savedMatch);
    state.playerEffects = [
      { playerId: "a", key: "limited", remainingUses: 2, usesPerTurn: 1 },
      { playerId: "b", key: "temporary", expiresAtTurn: state.turn + 1 },
    ];
    const rules = rulesForPlayer(state, "a");
    const selected = rules.effect("limited");
    assert.ok(selected);
    assert.equal(rules.effect("temporary"), undefined);
    assert.equal(consumeEffect(state, "b", selected), false);
    assert.equal(consumeEffect(state, "a", selected), true);
    assert.equal(consumeEffect(state, "a", selected), false);
    const saved = structuredClone(state);
    const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players);
    for (const id of ["a", "b", undefined]) {
      assert.equal(view(id).playerEffects, undefined);
      assert.equal(view(id).buildCosts, undefined);
    }
    assert.deepEqual(state, saved);
    if (expired) state.deadline = 900;
    const room = roomFor(state, t);
    if (expired) await room.alarmEvent();
    else await room.send("a", { type: "end" });
    assert.equal(room.state.turn, state.turn + 1);
    assert.deepEqual(room.state.playerEffects, [{ playerId: "a", key: "limited", remainingUses: 1, usesPerTurn: 1 }]);
    const next = rulesForPlayer(room.state, "a");
    assert.ok(next.effect("limited"));
    assert.equal(consumeEffect(room.state, "a", next.effect("limited")), true);
    assert.equal(next.effect("limited"), undefined);
  });
}

test("a purchase retry after reloading the saved match cannot draw a second card", async (t) => {
  const room = roomFor(savedMatch, t);
  mockRandom(t, () => 0);
  const purchase = { type: "buyDevelopment", purchaseId: "12345678-1234-1234-1234-123456789abc" };
  const result = await room.send("a", purchase);
  assert.deepEqual(result.cardMovement, { type: "purchase", card: "guard" });
  assert.equal(room.peers.b.last.cardMovement, undefined);
  assert.equal(room.peers.viewer.last.cardMovement, undefined);
  const saved = structuredClone(room.state);
  assert.deepEqual(saved.developmentThisTurn.purchaseIds, [purchase.purchaseId]);
  assert.equal((await room.send("a", purchase, savedMatch.revision)).type, "error");
  assert.deepEqual(room.state, saved);
});

for (const portPriority of [false, true]) {
  test((portPriority ? "Port Priority" : "Standard") + " builds and upgrades an ordinary port during play", async (t) => {
    const state = structuredClone(savedMatch);
    state.settings.portPriority = portPriority;
    state.buildings = [];
    state.roads = [{ ownerId: "a", edge: "0,-2|1,-1" }];
    state.hands.a.resources = { lumber: 4, wool: 2, grain: 4, brick: 4, ore: 5 };
    const room = roomFor(state, t);
    const placed = await room.send("a", { type: "build", kind: "settlement", target: "0,-2" });
    assert.equal(placed.type, "snapshot");
    assert.deepEqual(placed.bankTradeRates.lumber, [{ give: 4, receive: 1 }, { give: 3, receive: 1 }]);
    if (portPriority) {
      assert.equal(placed.resourceChoice.required, 1);
      assert.equal(placed.resourceChoice.source, "portPriority");
      await room.send("a", { type: "chooseResources", id: placed.resourceChoice.id, cards: { wool: 1 } });
    } else {
      assert.equal(placed.resourceChoice, undefined);
    }
    const upgraded = await room.send("a", { type: "build", kind: "city", target: "0,-2" });
    const quantity = portPriority ? 2 : 1;
    assert.deepEqual(upgraded.bankTradeRates.lumber, [{ give: 4, receive: 1 }, { give: 3, receive: quantity }]);
    const traded = await room.send("a", { type: "bankTrade", give: { lumber: 3 }, receive: { grain: quantity } });
    assert.equal(traded.type, "snapshot");
    assert.equal(traded.hand.resources.lumber, 0);
    assert.equal(traded.hand.resources.grain, upgraded.hand.resources.grain + quantity);
  });
}

test("parser accepts a resource choice and rejects malformed gameplay", () => {
  const choice = { type: "chooseResources", id: 12, cards: { brick: 1 } };
  assert.deepEqual(parseMatchAction(choice), choice);
  for (const command of [{ type: "build", kind: "boat", target: "x" }, { type: "discard", cards: {} },
    { type: "moveRobber", target: { q: 0.5, r: 0 } }, { type: "unknown" }]) {
    assert.equal(parseMatchAction(command), undefined);
  }
});

test("independent offers accept an older revision once, with a per-player watermark", async (t) => {
  const room = roomFor(savedMatch, t);
  const offer = { type: "offerTrade", give: { ore: 1 }, receive: { brick: 1 } };
  assert.equal((await room.send("a", offer, 11)).type, "snapshot");
  const saved = structuredClone(room.state);
  assert.equal((await room.send("a", offer, 11)).type, "error");
  assert.deepEqual(room.state, saved);
  assert.equal((await room.send("b", { type: "replyTrade", offerId: saved.tradeOffers[0].id, reply: "accept" }, 12)).type, "snapshot");
});

test("identified purchases accept distinct retries from the same turn and reject older turns", async (t) => {
  const room = roomFor(savedMatch, t);
  mockRandom(t, () => 0);
  const buy = (suffix) => ({ type: "buyDevelopment", purchaseId: "12345678-1234-1234-1234-123456789ab" + suffix });
  assert.equal((await room.send("a", buy("1"), 11)).type, "snapshot");
  assert.equal((await room.send("a", buy("2"), 11)).type, "snapshot");
  const saved = structuredClone(room.state);
  assert.equal((await room.send("a", buy("3"), 9)).type, "error");
  assert.deepEqual(room.state, saved);
});

for (const kind of ["roll", "discard", "chooseResources"]) {
  test("an expired " + kind + " is saved and delivered before the arriving retry is consumed", async (t) => {
    const state = structuredClone(savedMatch);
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
    mockRandom(t, () => 0);
    assert.equal((await room.send("a", command)).type, "snapshot");
    assert.equal(room.state.revision, state.revision + 1);
    assert.equal(room.deliveries.filter(m => m.type === "error").length, 0);
    assert.equal(room.deliveries.length, 3);
    assert.equal(room.state.rollDeadline, undefined);
  });
}

test("a timeout commits before rejection of the old seat's arriving action", async (t) => {
  const state = structuredClone(savedMatch);
  state.deadline = 900;
  const room = roomFor(state, t);
  assert.equal((await room.send("a", { type: "end" })).type, "error");
  assert.equal(room.state.activeSeat, 1);
  assert.equal(room.state.turn, 6);
  assert.deepEqual(room.deliveries.map(m => m.type), ["snapshot", "snapshot", "snapshot", "error"]);
});

test("while a seat is offline, decline and resource choice retain their exceptions", async (t) => {
  const state = structuredClone(savedMatch);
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
  assert.equal((await choiceRoom.send("a", { type: "chooseResources", id: 11, cards: { brick: 1 } })).type, "snapshot");
});

test("spectators cannot submit commands and idle alarms retain the match expiry", async (t) => {
  const state = structuredClone(savedMatch);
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
    const state = structuredClone(savedMatch);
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
    mockRandom(t, () => 0);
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
  const state = structuredClone(savedMatch);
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
  const state = structuredClone(savedMatch);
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

test("every expired deadline settles before an arriving command", (t) => {
  const state = structuredClone(savedMatch);
  // The discard window and the turn both ran out while the room slept.
  state.robberPhase = { rollId: 11, discards: { b: 1 }, discardDeadline: 2000 };
  mockRandom(t, () => 0);
  const game = resolveDefaultGame(state.settings).lifecycle;
  const prepared = game.prepareAction(state, "a", { type: "end" }, 70_000, true);
  assert.deepEqual(prepared.expired.discard.players, { b: { brick: 1 } });
  assert.equal(state.robberPhase, null);
  assert.equal(state.turn, savedMatch.turn + 1);
  assert.equal(state.activeSeat, 1);
  assert.equal(game.applyAction(state, "a", { type: "end" }, 70_000, state.revision, true), false);
});

test("one seed drives the board and every draw of a game, and stays out of snapshots", (t) => {
  t.mock.method(globalThis.crypto, "getRandomValues", (values) => { values[0] = 42; return values; });
  const players = [{ id: "a", name: "Alice" }, { id: "b", name: "Bob" }];
  const settings = { ...defaultMatchSettings, balancedDice: false };
  // Setup timeouts place at random, so two games from one seed must place identically.
  const play = () => {
    const state = restartMatch(createRoomLobby(), settings, 2, players);
    const game = resolveDefaultGame(state.settings);
    game.lifecycle.resume(state, 1000);
    for (let step = 0; step < 40 && state.setup; step += 1) {
      game.lifecycle.alarm(state, state.deadline, true);
    }
    return { state, game };
  };
  const first = play();
  const second = play();
  assert.equal(first.state.random.seed, 42);
  assert.deepEqual(first.state.board, second.state.board);
  assert.equal(first.state.setup, null);
  assert.equal(first.state.buildings.length, 4);
  assert.deepEqual(first.state.buildings, second.state.buildings);
  assert.deepEqual(first.state.roads, second.state.roads);
  assert.deepEqual(first.state.random, second.state.random);
  assert.ok(first.state.random.draws > 0);
  const snapshot = first.game.snapshotForPlayers(first.state, true, 1000, players)("a");
  assert.equal(JSON.stringify(snapshot).includes("draws"), false);
  assert.equal("random" in snapshot, false);
});

test("dry-streak tracking uses each recipient's threshold and settles a roll once", () => {
  const state = structuredClone(savedMatch);
  const bonus = createDryStreak((_, id) => id === "a" ? 1 : 0);
  bonus.recordRoll(state, []);
  assert.deepEqual(bonus.settleRoll(state), { claims: { a: 1 }, source: "dryStreak" });
  assert.equal(bonus.settleRoll(state), undefined);
  bonus.receivedResources(state, "b");
  assert.deepEqual(state.dryStreaks, { a: 1 });
  assert.equal(bonus.countFor(state, "b"), undefined);
});

test("Port Priority and dry streaks resolve independently across saved rolls and choices", async (t) => {
  const state = structuredClone(savedMatch);
  state.settings.portPriority = true;
  state.settings.dryStreakRolls = 1;
  state.buildings = [];
  mockRandom(t, () => 0);
  const room = roomFor(state, t);
  await room.send("a", { type: "end" });
  const rolled = await room.send("b", { type: "roll" });
  assert.equal(rolled.resourceChoice.source, "dryStreak");
  assert.deepEqual(room.state.resourceChoicePhase.claims, { a: 1, b: 1 });
  const choice = { type: "chooseResources", id: rolled.resourceChoice.id, cards: { brick: 1 } };
  await room.send("b", choice);
  assert.equal(room.peers.b.last.dryStreak, 0);
  assert.equal(room.peers.a.last.dryStreak, 1);
  assert.equal(room.peers.viewer.last.dryStreak, undefined);
  await room.send("a", choice);
  assert.equal(room.state.resourceChoicePhase, undefined);
  assert.deepEqual(room.state.dryStreaks, { a: 0, b: 0 });
});

test("gold choices count before dry streaks settle", async (t) => {
  const state = structuredClone(savedMatch);
  state.dryStreaks = { a: 2, b: 2 };
  state.dryRollRecipients = [];
  state.rollSteps = ["dryStreak"];
  state.resourceChoicePhase = { id: 11, deadline: 2000, claims: { a: 1 } };
  const room = roomFor(state, t);
  await room.send("a", { type: "chooseResources", id: 11, cards: { brick: 1 } });
  assert.deepEqual(room.state.dryStreaks, { a: 0, b: 3 });
  assert.equal(room.state.dryRollRecipients, undefined);
  assert.equal(room.state.resourceChoicePhase.source, "dryStreak");
  assert.deepEqual(room.state.resourceChoicePhase.claims, { b: 1 });
});

for (const seatCount of [2, 8]) {
  test("normal turns rotate through " + seatCount + " seats and return to the first", (t) => {
    const state = structuredClone(savedMatch);
    state.players = Array.from({ length: seatCount }, (_, index) => ({ id: "p" + index, name: "Seat " + index }));
    state.seatCount = seatCount;
    state.settings.dryStreakRolls = 0;
    state.hands = Object.fromEntries(state.players.map(({ id }) => [id, { resources: {}, development: {} }]));
    state.buildings = [];
    mockRandom(t, () => 0);
    const game = resolveDefaultGame(state.settings).lifecycle;
    assert.equal(game.isReady(state, new Set(state.players.map(({ id }) => id))), true);
    for (let index = 0; index < seatCount; index++) {
      assert.equal(state.activeSeat, index);
      assert.ok(game.applyAction(state, state.players[index].id, { type: "end" }, 1000, state.revision, true));
      const next = (index + 1) % seatCount;
      assert.equal(state.activeSeat, next);
      assert.ok(game.applyAction(state, state.players[next].id, { type: "roll" }, 1000, state.revision, true));
      assert.deepEqual(state.roll.dice, [1, 1]);
      assert.equal(state.dryStreaks, undefined);
      assert.equal(state.dryRollRecipients, undefined);
    }
    assert.equal(state.activeSeat, 0);
    assert.equal(state.turn, savedMatch.turn + seatCount);
  });
}

test("default game projection keeps targeted offers and private effects scoped to their recipients", () => {
  const state = structuredClone(savedMatch);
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
  const state = structuredClone(savedMatch);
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
  const env = { MATCHES };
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
  const env = { CLIENT_ID: "app", DISCORD_BOT_TOKEN: "bot-secret" };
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
      identity: { id: guest, name: "" }, development: { instantBots: true, godMode, playtestBots },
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
    identity: { id: "player", name: "Display Name", avatar: "avatar" },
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

test("Cheat Mode can draw separate offers for each player", async t => {
  const state = structuredClone(savedMatch);
  const enabledCheats = ["roadSurvey", "crowdedCorner", "developmentScout", "risingNumbers"];
  const settings = { ...state.settings, cheatMode: true, enabledCheats, separateCheatOffers: true };
  assert.equal(parseMatchAction({ type: "newGame", settings }).settings.separateCheatOffers, true);
  assert.equal(parseMatchAction({ type: "newGame", settings: { ...settings, separateCheatOffers: "yes" } }), undefined);
  state.settings = settings;
  state.setup = { index: 0, vertex: null };
  state.deadline = null;
  const values = [0, 0, 0, 0.99, 0.99, 0.99];
  mockRandom(t, () => values.shift() ?? 0);
  startCheatDraft(state);
  const view = resolveDefaultGame(settings).snapshotForPlayers(state, true, 1000, state.players);
  assert.deepEqual(view("a").cheatDraft.offers.map(({ id }) => id), ["roadSurvey", "crowdedCorner", "developmentScout"]);
  assert.deepEqual(view("b").cheatDraft.offers.map(({ id }) => id), ["risingNumbers", "developmentScout", "crowdedCorner"]);
  const room = roomFor(state, t);
  assert.equal((await room.send("a", { type: "chooseCheat", cheat: "risingNumbers" })).type, "error");
  await room.send("a", { type: "chooseCheat", cheat: "roadSurvey" });
  await room.send("b", { type: "chooseCheat", cheat: "risingNumbers" }, room.state.revision);
  assert.equal(room.state.cheats.picks.a.id, "roadSurvey");
  assert.equal(room.state.cheats.picks.b.id, "risingNumbers");
});

function cheatFixture(id, data = {}) {
  const state = structuredClone(savedMatch);
  state.settings.cheatMode = true;
  state.cheats = { offers: [], picks: { a: { id, ...data }, b: { id: "deepPockets", discardLimit: 10 } } };
  return state;
}

test("Cheat Mode draws three shared offers and accepts simultaneous picks before setup", async t => {
  const state = structuredClone(savedMatch);
  const settings = { ...state.settings, cheatMode: true, enabledCheats: ["surpriseSettlement", "surpriseCity", "deepPockets"] };
  const parse = settings => parseMatchAction({ type: "newGame", settings });
  assert.equal(parse({ ...settings, enabledCheats: ["deepPockets"] }), undefined);
  assert.deepEqual(parse(settings).settings.enabledCheats, settings.enabledCheats);
  state.settings = settings;
  state.setup = { index: 0, vertex: null };
  state.deadline = null;
  mockRandom(t, () => 0);
  startCheatDraft(state);
  const view = resolveDefaultGame(settings).snapshotForPlayers(state, true, 1000, state.players);
  assert.deepEqual(view("a").cheatDraft, view("b").cheatDraft);
  assert.deepEqual(view("a").cheatDraft.offers, [
    { id: "surpriseSettlement", round: 2 }, { id: "surpriseCity", round: 9 }, { id: "deepPockets", discardLimit: 11 },
  ]);
  assert.equal(view().cheatDraft, undefined);
  assert.equal(view("a").allowedActions.build, undefined);
  const room = roomFor(state, t);
  await room.send("a", { type: "chooseCheat", cheat: "deepPockets" });
  assert.equal(room.state.deadline, null);
  assert.equal(room.peers.b.last.cheatDraft.waiting, 1);
  assert.equal((await room.send("a", { type: "chooseCheat", cheat: "surpriseCity" })).type, "error");
  await room.send("b", { type: "chooseCheat", cheat: "deepPockets" }, state.revision);
  assert.equal(room.peers.a.last.cheatDraft, undefined);
  assert.equal(rulesForPlayer(room.state, "a").discardLimit, 11);
  assert.ok(room.state.deadline > 1000);
});

test("Quiet City keeps only its free setup city away from a 6 or 8", async t => {
  const state = cheatFixture("quietCity");
  state.board = createBoard(getDefaultBoardLayout());
  state.board.tiles[0].productionNumber = 6;
  state.setup = { index: 0, vertex: null };
  state.buildings = [];
  const room = roomFor(state, t);
  const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
  assert.equal(view.setup.piece, "city");
  assert.equal(view.cheatReady, true);
  assert.ok(view.options.city.length);
  assert.ok(view.options.city.every(vertex => buildingSiteAllowed(state.board, vertex)));
  const forbidden = tileVertices(state.board.tiles[0])[0].id;
  assert.ok(!view.options.city.includes(forbidden));
  const built = await room.send("a", { type: "build", kind: "city", target: view.options.city[0] });
  assert.equal(built.setup.piece, "road");
  assert.equal(built.cheatReady, undefined);
  assert.equal(room.state.buildings[0].kind, "city");
  assert.deepEqual(room.state.hands.a.resources, state.hands.a.resources);

  // The second setup settlement and everything after setup may use the same site.
  const project = state => resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
  const second = { ...structuredClone(state), setup: { index: 3, vertex: null } };
  assert.equal(project(second).setup.piece, "settlement");
  assert.ok(project(second).options.settlement.includes(forbidden));
  const later = { ...cheatFixture("quietCity"), board: state.board, buildings: [],
    roads: [{ ownerId: "a", edge: [...boardGraph(state.board).edges.values()].find(({ from, to }) => [from.id, to.id].includes(forbidden)).id }] };
  later.hands.a.resources = { brick: 5, lumber: 5, grain: 5, wool: 5, ore: 5 };
  assert.ok(project(later).options.settlement.includes(forbidden));
  assert.ok(project({ ...later, buildings: [{ ownerId: "a", vertex: forbidden, kind: "settlement" }] }).options.city.includes(forbidden));
});

for (const [id, kind, round] of [["surpriseSettlement", "settlement", 2], ["surpriseCity", "city", 11]]) {
  test(id + " unlocks after its advertised round and can be used once", async t => {
    const state = cheatFixture(id, { round });
    state.board.tiles[0].productionNumber = kind === "settlement" ? 6 : 5;
    state.buildings = [];
    state.roads = [{ ownerId: "a", edge: "0,-2|1,-1" }];
    state.hands.a.resources = {};
    state.turn = round * state.seatCount;
    state.roll.turn = state.turn - 1;
    const project = state => resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
    assert.deepEqual(project(state).options[kind], []);
    assert.equal(project(state).cheatReady, undefined);
    assert.equal(project(state).completedRollRounds, round - 1);
    state.roll.turn = state.turn;
    const view = project(state);
    assert.equal(view.completedRollRounds, round);
    assert.equal(view.cheatReady, true);
    const noSite = project({ ...state, roads: [] });
    assert.equal(noSite.cheatReady, true);
    assert.equal(noSite.freeBuildTargets, undefined);
    assert.equal(project({ ...state, activeSeat: 1 }).cheatReady, true);
    if (kind === "settlement") {
      const tiles = state.board.tiles.map((tile, index) => index === 0 ? { ...tile, productionNumber: 8 } : tile);
      assert.ok(project({ ...state, board: { ...state.board, tiles } }).freeBuildTargets.settlement.includes("0,-2"));
    } else {
      const tiles = state.board.tiles.map((tile, index) => index === 0 ? { ...tile, productionNumber: 6 } : tile);
      const restricted = project({ ...state, board: { ...state.board, tiles } });
      assert.equal(restricted.cheatReady, true);
      assert.ok(!restricted.options.city.includes("0,-2"));
    }
    assert.ok(view.options[kind].includes("0,-2"));
    assert.ok(view.freeBuildTargets[kind].includes("0,-2"));
    const room = roomFor(state, t);
    const action = { type: "build", kind, target: "0,-2" };
    const placed = await room.send("a", action);
    assert.equal(placed.cheatReady, undefined);
    assert.equal(room.state.buildings[0].kind, kind);
    assert.equal(room.state.cheats.picks.a.used, true);
    assert.deepEqual(room.state.hands.a.resources, {});
    assert.equal((await room.send("a", action, view.revision)).type, "error");
  });
}

test("Tijssens' Castle upgrades two cities from the first round for 3 points and 3 resources", async t => {
  const state = cheatFixture("tijssensCastle");
  state.buildings = [{ ownerId: "a", vertex: "0,-2", kind: "city" }, { ownerId: "a", vertex: "3,1", kind: "city" },
    { ownerId: "a", vertex: "0,2", kind: "city" }, { ownerId: "b", vertex: "2,-2", kind: "city" }];
  state.hands.a.resources = { brick: 6, grain: 3, ore: 9 };
  const project = (state, id = "a") => resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)(id);
  const atRound = round => {
    state.turn = round * state.seatCount;
    state.roll.turn = state.turn - 1;
    return project(state);
  };
  assert.deepEqual(project({ ...state, setup: { index: 0, vertex: null } }).options.castle, []);
  assert.equal(atRound(20).options.castle.length, 3);
  const open = atRound(1);
  assert.deepEqual(open.options.castle.sort(), ["0,-2", "0,2", "3,1"]);
  assert.equal(open.cheatReady, true);
  assert.equal(open.supply.castle, 2);
  assert.equal(project(state, "b").supply.castle, 0);
  assert.deepEqual(project(state, "b").options.castle, []);

  const room = roomFor(state, t);
  assert.equal((await room.send("a", { type: "build", kind: "castle", target: "2,-2" })).type, "error");
  await room.send("a", { type: "build", kind: "castle", target: "0,-2" });
  const built = await room.send("a", { type: "build", kind: "castle", target: "3,1" });
  assert.deepEqual(built.hand.resources, { brick: 2, grain: 1, ore: 3 });
  assert.deepEqual(room.state.buildings.map(({ kind }) => kind), ["castle", "castle", "city", "city"]);
  assert.equal(built.supply.castle, 0);
  assert.equal(built.supply.city, 1);
  assert.deepEqual(built.options.castle, []);

  const after = room.state;
  const breakdown = project(after).players.find(({ id }) => id === "a").scoreBreakdown;
  assert.equal(breakdown.castles, 6);
  assert.equal(breakdown.cities, 2);
  const castle = after.buildings[0];
  assert.equal(rulesForPlayer(after, "a").production({ building: castle, tile: after.board.tiles[0] }), 3);
});

test("the activity log marks each new round with the number cheats count", async t => {
  const state = cheatFixture("surpriseSettlement", { round: 2 });
  // Empty rolls would otherwise open a dry-streak choice before the turn can end.
  state.settings.dryStreakRolls = 0;
  Object.assign(state, { turn: 1, roll: null, activeSeat: 0, deadline: null, rollDeadline: 2000, activityLog: [], buildings: [] });
  mockRandom(t, () => 0);
  const room = roomFor(state, t);
  const rounds = () => room.state.activityLog.filter(({ round }) => round !== undefined).map(({ message, round, turn }) => ({ message, round, turn }));
  for (let turn = 1; turn <= 5; turn += 1) {
    const id = turn % 2 ? "a" : "b";
    const view = await room.send(id, { type: "roll" });
    assert.equal(view.type, "snapshot");
    assert.equal(rounds().length, Math.ceil(turn / 2));
    assert.equal(room.peers.a.last.completedRollRounds, Math.floor(turn / 2));
    if (turn < 5) assert.equal((await room.send(id, { type: "end" })).type, "snapshot");
  }
  assert.deepEqual(rounds(), [1, 2, 3].map(round => ({ message: `Round ${round}`, round, turn: round * 2 - 1 })));
  const log = room.state.activityLog;
  assert.match(log[log.findIndex(({ round }) => round === 3) + 1].message, / rolled /);
  assert.deepEqual(room.peers.a.last.activityLog.map(({ round }) => round), log.map(({ round }) => round));
});

test("the activity log counts how often one player robs another", () => {
  const state = structuredClone(savedMatch);
  const name = id => state.players.find(player => player.id === id).name;
  const rob = (toPlayerId, fromPlayerId) => {
    recordCardEffects(state, { theft: { fromPlayerId, toPlayerId, resource: "brick" } });
    return state.activityLog.at(-1);
  };
  assert.equal(rob("a", "b").message, `${name("a")} robbed ${name("b")}.`);
  assert.equal(rob("a", "b").message, `${name("a")} robbed ${name("b")} for the 2nd time.`);
  assert.equal(rob("b", "a").message, `${name("b")} robbed ${name("a")}.`);
  const endings = Array.from({ length: 21 }, () => rob("a", "b").message.match(/the (\w+) time/)[1]);
  assert.deepEqual([0, 1, 8, 9, 10, 18, 19, 20].map(index => endings[index]),
    ["3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd"]);
  // The count outlives the entries the log drops.
  state.activityLog = [];
  const entry = rob("a", "b");
  assert.match(entry.message, /for the 24th time\.$/);
  assert.deepEqual(entry.mentions.map(({ playerId, start, end }) => [playerId, entry.message.slice(start, end)]),
    [["a", name("a")], ["b", name("b")]]);
});

for (const automatic of [false, true]) {
  test("the last " + (automatic ? "automatic" : "manual") + " roll completes the round before the turn ends", async t => {
    const state = cheatFixture("surpriseSettlement", { round: 2 });
    state.turn = 4;
    state.roll.turn = 3;
    state.activeSeat = 1;
    state.deadline = null;
    state.rollDeadline = automatic ? 1000 : 2000;
    state.buildings = [];
    mockRandom(t, () => 0);
    const room = roomFor(state, t);
    const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
    assert.equal(view.completedRollRounds, 1);
    assert.equal(view.cheatReady, undefined);
    if (automatic) await room.alarmEvent();
    else await room.send("b", { type: "roll" });
    assert.equal(room.state.turn, 4);
    assert.equal(room.state.activeSeat, 1);
    assert.equal(room.peers.a.last.completedRollRounds, 2);
    assert.equal(room.peers.a.last.cheatReady, true);
    assert.equal(room.peers.a.last.freeBuildTargets, undefined);
  });
}

for (const uses of [undefined, 1]) test("Crowded Corner allows two adjacent towns even on a 6, after " + (uses ?? 0) + " uses", async t => {
  const state = cheatFixture("crowdedCorner", { uses });
  state.buildings = [{ ownerId: "b", vertex: "0,-2", kind: "settlement" }];
  state.roads = [{ ownerId: "a", edge: "0,-2|1,-1" }];
  state.hands.a.resources = { lumber: 2, brick: 2, grain: 2, wool: 2 };
  const room = roomFor(state, t);
  const project = state => resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players);
  assert.equal(project(state)("a").cheatReady, true);
  assert.equal(project(state)("b").cheatReady, undefined);
  assert.equal(project(state)().cheatReady, undefined);
  assert.equal(project({ ...state, deadline: 1000 })("a").cheatReady, undefined);
  assert.equal(project({ ...state, hands: { ...state.hands, a: { resources: {}, development: {} } } })("a").cheatReady, undefined);
  assert.equal(project({ ...state, buildings: [] })("a").cheatReady, undefined);
  const built = await room.send("a", { type: "build", kind: "settlement", target: "1,-1" });
  assert.equal(built.type, "snapshot");
  assert.equal(built.cheatReady, undefined);
  assert.equal(room.state.cheats.picks.a.uses, (uses ?? 0) + 1);
  assert.equal(room.state.cheats.picks.a.used, uses ? true : undefined);
  assert.equal(rulesForPlayer(room.state, "a").canBuildNextToNeighbor, !uses);
  assert.deepEqual(room.state.hands.a.resources, { lumber: 1, brick: 1, grain: 1, wool: 1 });
});

for (const id of ["roadSurvey", "risingNumbers"]) {
  test(id + " triggers on the second setup placement", async t => {
    const state = cheatFixture(id);
    state.board = createBoard(getDefaultBoardLayout());
    state.setup = { index: 2, vertex: null };
    state.buildings = [];
    state.hands.a.resources = {};
    state.hands.b.resources = {};
    const project = state => resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
    const view = project(state);
    assert.equal(view.cheatReady, id === "risingNumbers" ? true : undefined);
    const candidate = view.options.settlement[0];
    assert.ok(candidate);
    const adjacent = state.board.tiles.filter(tile => tileVertices(tile).some(point => point.id === candidate));
    // Low numbers rise, high numbers fall, and 6 and 8 stay because 7 is skipped.
    const before = [2, 5, 6, 8, 9, 12];
    const after = [3, 6, 6, 8, 8, 11];
    if (id === "risingNumbers") adjacent.forEach((tile, index) => { tile.productionNumber = before[index]; });
    const room = roomFor(state, t);
    const placed = await room.send("a", { type: "build", kind: "settlement", target: candidate });
    assert.equal(placed.cheatReady, undefined);
    if (id === "risingNumbers") {
      assert.deepEqual(room.state.board.tiles.filter(tile => tileVertices(tile).some(point => point.id === candidate))
        .map(tile => tile.productionNumber), after.slice(0, adjacent.length));
    } else {
      // Normal setup roads still start at the settlement.
      assert.ok(placed.options.road.every(edge => edge.split("|").includes(candidate)));
      const firstRoad = placed.options.road[0];
      const first = await room.send("a", { type: "build", kind: "road", target: firstRoad });
      // The extra road may also continue from the far end of the first road.
      const farEnd = firstRoad.split("|").find(vertex => vertex !== candidate);
      const extended = first.options.road.filter(edge => !edge.split("|").includes(candidate));
      assert.ok(extended.length > 0);
      assert.ok(extended.every(edge => edge.split("|").includes(farEnd)));
      assert.equal(first.setup.index, 2);
      assert.equal(first.setup.piece, "road");
      assert.equal(first.cheatReady, true);
      // Road Survey grants two extra roads before setup moves on.
      const second = await room.send("a", { type: "build", kind: "road", target: first.options.road[0] });
      assert.equal(second.setup.index, 2);
      assert.equal(second.setup.piece, "road");
      assert.equal(second.cheatReady, true);
      const third = await room.send("a", { type: "build", kind: "road", target: second.options.road[0] });
      assert.equal(third.setup.index, 3);
      assert.equal(third.cheatReady, undefined);
      assert.equal(room.state.roads.length, 3);
      assert.equal(room.state.cheats.extraSetupRoads, undefined);
    }
  });
}

for (const expired of [false, true]) {
  test("Development Scout offers three private cards and charges once " + (expired ? "on timeout" : "on selection"), async t => {
    const state = cheatFixture("developmentScout");
    state.deck = ["guard", "guard", "tradeControl", "harvest"];
    let now = 1000;
    const room = roomFor(state, t);
    t.mock.method(Date, "now", () => now);
    mockRandom(t, () => 0);
    const buy = { type: "buyDevelopment", purchaseId: "12345678-1234-1234-1234-123456789abc" };
    const offered = await room.send("a", buy);
    assert.deepEqual(offered.developmentPurchaseOptions, ["guard", "tradeControl", "harvest"]);
    // Paying for the cards adds the usual action time, as a normal purchase does.
    const deadline = state.deadline + 5_000;
    assert.equal(offered.deadline, deadline);
    assert.equal(room.alarm, deadline);
    assert.equal(room.peers.b.last.developmentPurchaseOptions, undefined);
    assert.equal(room.peers.viewer.last.developmentPurchaseOptions, undefined);
    assert.equal((await room.send("a", buy, state.revision)).type, "error");
    assert.equal((await room.send("b", { type: "chooseDevelopmentPurchase", card: "guard" })).type, "error");
    if (expired) {
      now = deadline - 1;
      await room.alarmEvent();
      assert.ok(room.state.developmentPurchase);
      now = deadline;
      await room.alarmEvent();
      assert.equal(room.state.turn, state.turn + 1);
      assert.equal(room.state.activeSeat, 1);
    } else {
      now += 500;
      await room.send("a", { type: "chooseDevelopmentPurchase", card: "tradeControl" });
      assert.equal(room.state.deadline, deadline);
      assert.equal(room.state.turn, state.turn);
    }
    const card = expired ? "guard" : "tradeControl";
    assert.equal(room.state.hands.a.development[card], 1);
    assert.equal(room.state.deck.length, 3);
    assert.deepEqual(room.state.hands.a.resources, { ore: 5, grain: 2, wool: 2 });
    assert.equal(room.state.developmentPurchase, undefined);
  });
}

test("eight seats can finish setup with a mix of Quiet City and Road Survey", t => {
  let seed = 41;
  mockRandom(t, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  const state = structuredClone(savedMatch);
  state.board = createBoard(getDefaultBoardLayout());
  state.seatCount = 8;
  state.players = Array.from({ length: 8 }, (_, index) => ({ id: "p" + index, name: "Seat " + index }));
  state.hands = Object.fromEntries(state.players.map(({ id }) => [id, { resources: {}, development: {} }]));
  state.settings.cheatMode = true;
  state.cheats = { offers: [], picks: Object.fromEntries(state.players.map(({ id }, index) =>
    [id, { id: index % 2 ? "quietCity" : "roadSurvey" }])) };
  state.buildings = [];
  state.roads = [];
  state.setup = { index: 0, vertex: null };
  const game = resolveDefaultGame(state.settings);
  for (let move = 0; state.setup && move < 48; move += 1) {
    const { id } = state.players[state.activeSeat];
    const view = game.snapshotForPlayers(state, true, 1000, state.players)(id);
    const kind = view.setup.piece;
    const target = view.options[kind][0];
    assert.ok(target, `Setup placement ${state.setup.index} has a legal ${kind}`);
    assert.ok(game.lifecycle.applyAction(state, id, { type: "build", kind, target }, 1000, state.revision, true));
    if (state.resourceChoicePhase) {
      const choice = { type: "chooseResources", id: state.resourceChoicePhase.id,
        cards: { brick: state.resourceChoicePhase.claims[id] } };
      assert.ok(game.lifecycle.applyAction(state, id, choice, 1000, state.revision, true));
    }
  }
  assert.equal(state.setup, null);
  assert.equal(state.buildings.filter(piece => piece.kind === "city").length, 4);
  assert.equal(state.buildings.length, 16);
  // Every seat places two roads, and each Road Survey seat places two more.
  assert.equal(state.roads.length, 24);
});

test("Quiet City may use a 6 or 8 in setup when no other site is left", async t => {
  const state = cheatFixture("quietCity");
  state.board = createBoard(getDefaultBoardLayout());
  for (const tile of state.board.tiles) tile.productionNumber = 6;
  state.setup = { index: 0, vertex: null };
  state.buildings = [];
  const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
  assert.equal(view.setup.piece, "city");
  assert.ok(view.options.city.length);
  const target = view.options.city[0];
  assert.equal(buildingSiteAllowed(state.board, target), false);
  const room = roomFor(state, t);
  assert.equal((await room.send("a", { type: "build", kind: "city", target })).setup.piece, "road");
  assert.deepEqual(room.state.buildings, [{ ownerId: "a", vertex: target, kind: "city" }]);
});

test("setup continues when a later Quiet City placement cannot avoid a 6 or 8", () => {
  const state = cheatFixture("quietCity");
  state.board = createBoard(getDefaultBoardLayout());
  for (const tile of state.board.tiles) tile.productionNumber = 6;
  state.buildings = [];
  state.setup = { index: 2, vertex: null };
  state.activeSeat = 1;
  const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("b");
  assert.equal(view.setup.piece, "settlement");
  assert.ok(view.options.settlement.length);
});

test("Port Priority rewards a Quiet City setup city on a port", async t => {
  const state = cheatFixture("quietCity");
  state.settings.portPriority = true;
  for (const tile of state.board.tiles) {
    if (tileVertices(tile).some(({ id }) => id === "0,-2") && [6, 8].includes(tile.productionNumber)) tile.productionNumber = 5;
  }
  state.buildings = [];
  state.setup = { index: 0, vertex: null };
  const view = resolveDefaultGame(state.settings).snapshotForPlayers(state, true, 1000, state.players)("a");
  assert.ok(view.options.city.includes("0,-2"));
  const room = roomFor(state, t);
  const placed = await room.send("a", { type: "build", kind: "city", target: "0,-2" });
  assert.equal(placed.resourceChoice?.required, 1);
  assert.equal(placed.resourceChoice?.source, "portPriority");
});

test("new buildings cannot use the endpoints of another player's setup road", () => {
  const state = cheatFixture("roadSurvey");
  state.buildings = [];
  state.setup = { index: 0, vertex: null };
  state.seatCount = 1;
  const game = resolveDefaultGame(state.settings);
  const options = () => game.snapshotForPlayers(state, true, 1000, state.players)("a").options.settlement;
  assert.ok(options().includes("0,-2"));
  state.roads = [{ ownerId: "b", edge: "0,-2|1,-1" }];
  assert.ok(!options().includes("0,-2"));
  assert.ok(!options().includes("1,-1"));
});

for (const [seconds, connected] of [[15, true], [65, false]]) {
  test("cheat deadline uses the configured turn time with a 30-second floor " + seconds, async t => {
    const state = structuredClone(savedMatch);
    state.settings = { ...state.settings, turnSeconds: seconds, cheatMode: true,
      enabledCheats: ["surpriseSettlement", "surpriseCity", "deepPockets"] };
    state.setup = { index: 0, vertex: null };
    state.deadline = null;
    mockRandom(t, () => 0);
    startCheatDraft(state, 1000);
    const deadline = 1000 + Math.max(30, seconds) * 1000;
    assert.equal(state.cheats.deadline, deadline);
    let now = 1000;
    const room = roomFor(state, t);
    t.mock.method(Date, "now", () => now);
    const picked = await room.send("a", { type: "chooseCheat", cheat: "deepPockets" });
    assert.equal(picked.cheatDraft.deadline, deadline);
    assert.equal(room.alarm, deadline);
    if (!connected) room.peers.b.readyState = WebSocket.CLOSED;
    now = deadline;
    await room.alarmEvent();
    assert.equal(room.state.cheats.picks.a.id, "deepPockets");
    assert.equal(room.state.cheats.picks.b.id, "surpriseSettlement");
    assert.equal(room.peers.a.last.cheatDraft, undefined);
    assert.equal(room.state.deadline !== null, connected);
    const saved = structuredClone(room.state);
    await room.send("b", { type: "chooseCheat", cheat: "surpriseCity" }, state.revision);
    assert.deepEqual(room.state, saved);
  });
}

test("Take Two and Take All pick at random when time runs out, and play goes on", async t => {
  const open = (card, change = () => {}) => {
    const state = structuredClone(savedMatch);
    state.hands.a.development = { [card]: 1 };
    change(state);
    return roomFor(state, t);
  };
  const total = (hand) => Object.values(hand.resources).reduce((sum, count) => sum + count, 0);

  const takeTwo = open("harvest");
  const before = total(takeTwo.state.hands.a);
  let view = await takeTwo.send("a", { type: "playDevelopment", card: "harvest" });
  const { deadline } = view.developmentStep;
  assert.equal(deadline, 1000 + 30_000);
  assert.equal(takeTwo.alarm, deadline);
  assert.deepEqual(takeTwo.peers.b.last.developmentStep, { type: "waiting", deadline });
  const { remainingMs } = takeTwo.state;
  Date.now.mock.mockImplementation(() => deadline);
  await takeTwo.alarmEvent();
  assert.equal(total(takeTwo.state.hands.a), before + 2);
  assert.equal(takeTwo.state.developmentChoice, null);
  assert.equal(takeTwo.state.developmentChoiceDeadline, undefined);
  assert.equal(takeTwo.state.turn, savedMatch.turn);
  assert.equal(takeTwo.state.deadline, deadline + remainingMs);

  // Bob only holds brick, so that is the one resource worth taking. The late answer is not an error.
  t.mock.restoreAll();
  const takeAll = open("tradeControl");
  await takeAll.send("a", { type: "playDevelopment", card: "tradeControl" });
  Date.now.mock.mockImplementation(() => takeAll.state.developmentChoiceDeadline ?? deadline);
  view = await takeAll.send("a", { type: "chooseDevelopment", cards: { ore: 1 } });
  assert.equal(view.type, "snapshot");
  assert.equal(takeAll.state.hands.a.resources.brick, 2);
  assert.equal(total(takeAll.state.hands.b), 0);

  // With a seat offline the player can still pick, and the turn stays paused.
  t.mock.restoreAll();
  const offline = open("tradeControl");
  await offline.send("a", { type: "playDevelopment", card: "tradeControl" });
  offline.peers.b.readyState = WebSocket.CLOSED;
  await offline.send("a", { type: "chooseDevelopment", cards: { brick: 1 } });
  assert.equal(offline.state.hands.a.resources.brick, 2);
  assert.equal(offline.state.deadline, null);
});
