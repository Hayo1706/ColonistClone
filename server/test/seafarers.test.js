import assert from "node:assert/strict";
import test from "node:test";
import legacy from "./fixtures/legacy-match.json";
import { createBoard } from "../src/board/createBoard";
import { findBoardLayout } from "../src/board/findBoardLayout";
import { expansions } from "../../shared/expansions";
import { boardGraph, tileVertices } from "../../shared/boardGraph";
import { isSeaPosition, islandAt, seaGeometry, tileEdges } from "../../shared/seafarers";
import { discoverAlong } from "../src/game/building";
import { mapCatalog } from "../src/board/mapCatalog.generated.js";
import { playerLongestRoadPath } from "../../shared/longestRoad";
import { resolveDefaultGame } from "../src/game/modes/defaultGame";
import { applyMatchAction } from "../src/game/turn/applyMatchAction";
import { parseMatchAction } from "../src/rooms/parseMatchAction";
import { scoreBreakdown } from "../src/game/scoring/scoring";
import { createMatch } from "../src/game/turn/turns";
import { randomTesting } from "../src/game/random";

const now = 1000;

function seafarersMatch({ mapId = "scattered-isles", buildings = [], ships = [], roads = [], hands } = {}) {
  const state = structuredClone(legacy);
  state.settings = { ...state.settings, expansionId: "seafarers", mapId };
  state.board = createBoard(findBoardLayout(mapId), () => 0.5);
  state.robber = null;
  state.buildings = buildings;
  state.roads = roads;
  state.ships = ships;
  state.pirate = null;
  state.homeIslands = {};
  state.hands = hands ?? {
    a: { resources: { lumber: 9, wool: 9, brick: 9, grain: 9, ore: 9 }, development: {} },
    b: { resources: { brick: 2 }, development: {} },
  };
  return state;
}

function view(state, playerId = "a") {
  return resolveDefaultGame(state.settings).snapshotForPlayers(state, true, now, state.players)(playerId);
}

function act(state, playerId, action) {
  return applyMatchAction(resolveDefaultGame(state.settings).policy, state, playerId, action, now);
}

function islandVertices(board, index) {
  return new Set(board.islands[index].tiles.flatMap((tile) => tileVertices(tile).map(({ id }) => id)));
}

// The shortest chain of sea sides from one island's coast to another's.
function seaRoute(board, fromIsland, toIsland) {
  const { shipEdges } = seaGeometry(board);
  const start = islandVertices(board, fromIsland);
  const goal = islandVertices(board, toIsland);
  const previous = new Map([...start].map((vertex) => [vertex, null]));
  const queue = [...start];
  while (queue.length) {
    const vertex = queue.shift();
    if (goal.has(vertex)) {
      const edges = [];
      for (let at = vertex; previous.get(at); at = previous.get(at).from) edges.unshift(previous.get(at).edge);
      const first = previous.get(vertex) && edges.length ? shipEdges.get(edges[0]) : undefined;
      const origin = [first.from.id, first.to.id].find((id) => start.has(id));
      return { origin, edges, landing: vertex };
    }
    for (const edge of shipEdges.values()) {
      const next = edge.from.id === vertex ? edge.to.id : edge.to.id === vertex ? edge.from.id : undefined;
      if (!next || previous.has(next)) continue;
      previous.set(next, { from: vertex, edge: edge.id });
      queue.push(next);
    }
  }
}

test("maps tag islands with ids and bonus points and place the pirate at sea", () => {
  for (const [mapId] of mapCatalog) {
    const board = createBoard(findBoardLayout(mapId));
    // Every map has a pirate start hex, drawn as water like a desert at sea.
    assert.ok(board.pirate && isSeaPosition(board, board.pirate), mapId);
    assert.ok(board.water.some(({ q, r }) => q === board.pirate.q && r === board.pirate.r), mapId);
    assert.equal(board.islands[0].id, 0, mapId);
  }
  for (const mapId of expansions.seafarers.mapIds) {
    const board = createBoard(findBoardLayout(mapId));
    assert.ok(board.islands?.length > 1, mapId);
    const covered = board.islands.flatMap(({ tiles }) => tiles.map(({ q, r }) => `${q},${r}`));
    // Fog that hides open sea belongs to no island.
    assert.equal(new Set(covered).size, board.tiles.filter(({ sea }) => !sea).length, mapId);
    // Maps that list water keep every sea hex on the drawn board.
    const drawn = new Set([...board.water, ...board.boats].map(({ q, r }) => `${q},${r}`));
    assert.ok(board.water.length && seaGeometry(board).sea.every(({ q, r }) => drawn.has(`${q},${r}`)), mapId);
  }
  const isles = createBoard(findBoardLayout("scattered-isles"));
  assert.deepEqual(isles.islands.map(({ id, bonusPoints, tiles }) => [id, bonusPoints, tiles.length]), [
    [0, 0, 19], [1, 2, 3], [2, 2, 3], [3, 2, 4],
  ]);
  assert.deepEqual(isles.pirate, { q: 5, r: 2 });

  // Untagged land is the main island, and the pirate cell alone does not limit the sea.
  const small = { tiles: [[{ type: "land" }, { type: "land" }, { type: "pirate" }], [{ type: "land", island: 1, bonusPoints: 3 }]] };
  assert.throws(() => createBoard(small), /Neighbouring land tiles need the same island/);
  small.tiles[1].unshift(null, null, null);
  const board = createBoard(small);
  assert.deepEqual(board.islands.map(({ id, bonusPoints }) => [id, bonusPoints]), [[0, 0], [1, 3]]);
  assert.ok(seaGeometry(board).sea.length > 1);

  const layout = structuredClone(findBoardLayout("scattered-isles"));
  layout.rows[1].tiles[7].bonusPoints = 3;
  assert.throws(() => createBoard(layout), /Island 1 has two bonusPoints values/);
  layout.rows[1].tiles[7] = { resource: "random", island: -1 };
  assert.throws(() => createBoard(layout), /island must be a whole number/);
  layout.rows[1].tiles[7] = "pirate";
  assert.throws(() => createBoard(layout), /only one pirate/);
});

test("Seafarers settings normalize and standard games have no ships", () => {
  const settings = parseMatchAction({ type: "newGame", settings: { maxCards: 7, winningPoints: 13, expansionId: "seafarers" } }).settings;
  assert.equal(settings.mapId, "mainland-isles");
  assert.equal(parseMatchAction({ type: "newGame", settings: { ...settings, mapId: "classic" } }), undefined);
  const standard = createMatch(createBoard(findBoardLayout("twin-peaks")));
  assert.equal(standard.ships, undefined);
  const seafarers = createMatch(createBoard(findBoardLayout("twin-peaks")), settings);
  assert.deepEqual(seafarers.ships, []);
  assert.deepEqual(seafarers.pirate, { q: 5, r: 2 });

  const classic = structuredClone(legacy);
  const snapshot = view(classic);
  assert.deepEqual(snapshot.options.ship, []);
  assert.equal(snapshot.supply.ship, 0);
  assert.equal(snapshot.ships, undefined);
  assert.equal(snapshot.players[0].scoreBreakdown.islands, undefined);
  assert.ok(snapshot.robberStep === null);
  assert.deepEqual(parseMatchAction({ type: "moveShip", from: "a", to: "b", revision: 1 }), { type: "moveShip", from: "a", to: "b" });
});

test("ships sail from a coastal settlement to a new island and earn its bonus once", () => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { origin, edges, landing } = seaRoute(board, 0, 1);
  const state = seafarersMatch({ buildings: [{ ownerId: "a", vertex: origin, kind: "settlement" }] });
  state.homeIslands = { a: [0] };

  let snapshot = view(state);
  assert.ok(snapshot.options.ship.includes(edges[0]));
  assert.ok(snapshot.options.ship.every((id) => seaGeometry(state.board).shipEdges.has(id)));
  assert.equal(snapshot.supply.ship, 15);
  assert.ok(act(state, "a", { type: "build", kind: "ship", target: edges[0] }));
  assert.deepEqual(state.ships, [{ ownerId: "a", edge: edges[0] }]);
  assert.equal(state.hands.a.resources.lumber, 8);
  assert.equal(state.hands.a.resources.wool, 8);
  assert.equal(state.hands.a.resources.brick, 9);
  // Roads never extend from a ship.
  assert.ok(!view(state).options.road.some((id) => !boardGraph(state.board).edges.has(id)));

  state.ships = edges.map((edge) => ({ ownerId: "a", edge }));
  snapshot = view(state);
  assert.ok(snapshot.options.settlement.includes(landing));
  assert.equal(islandAt(state.board, landing), 1);
  assert.equal(snapshot.players[0].scoreBreakdown.islands, 0);
  assert.ok(act(state, "a", { type: "build", kind: "settlement", target: landing }));
  assert.equal(scoreBreakdown(state, "a", false).islands, 2);
  // Everyone sees which building earned the bonus, so the board can mark it.
  assert.deepEqual(view(state, "b").islandBonuses, { [landing]: 2 });

  // A second settlement on the same island adds nothing, and home islands never pay.
  state.homeIslands = { a: [0, 1] };
  assert.equal(scoreBreakdown(state, "a", false).islands, 0);
});

test("setup can place a ship beside a coastal settlement and records the home island", () => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { origin, edges } = seaRoute(board, 0, 1);
  const state = seafarersMatch();
  state.setup = { index: 0, vertex: null };
  state.deadline = 61000;
  // Starting settlements stay on the main island.
  const sites = view(state).options.settlement;
  assert.ok(sites.length && sites.every((vertex) => islandAt(state.board, vertex) === 0));
  const outer = [...islandVertices(state.board, 1)].find((vertex) => boardGraph(state.board).vertices.has(vertex));
  assert.equal(act(state, "a", { type: "build", kind: "settlement", target: outer }), false);
  assert.ok(act(state, "a", { type: "build", kind: "settlement", target: origin }));
  assert.deepEqual(state.homeIslands, { a: [0] });
  const snapshot = view(state);
  assert.equal(snapshot.setup.piece, "road");
  assert.ok(snapshot.options.ship.includes(edges[0]));
  const hand = structuredClone(state.hands.a);
  assert.ok(act(state, "a", { type: "build", kind: "ship", target: edges[0] }));
  assert.deepEqual(state.hands.a, hand);
  assert.equal(state.setup.index, 1);
  assert.equal(state.activeSeat, 1);
});

test("one open ship per turn can sail, but not one built this turn or one in a closed route", () => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { origin, edges } = seaRoute(board, 0, 1);
  const state = seafarersMatch({
    buildings: [{ ownerId: "a", vertex: origin, kind: "settlement" }],
    ships: edges.slice(0, 2).map((edge) => ({ ownerId: "a", edge })),
  });
  let snapshot = view(state);
  // Only the far ship ends the route.
  assert.deepEqual(Object.keys(snapshot.shipMoves), [edges[1]]);
  assert.equal(snapshot.allowedActions.moveShip, true);
  const target = snapshot.shipMoves[edges[1]].find((id) => id !== edges[2]);
  assert.equal(act(state, "a", { type: "moveShip", from: edges[0], to: target }), false);
  assert.ok(act(state, "a", { type: "moveShip", from: edges[1], to: target }));
  assert.ok(state.ships.some(({ edge }) => edge === target));
  assert.equal(view(state).shipMoves, undefined);

  // A ship built this turn waits.
  state.shipTurn = undefined;
  assert.ok(act(state, "a", { type: "build", kind: "ship", target: edges[1] }));
  assert.ok(!Object.keys(view(state).shipMoves ?? {}).includes(edges[1]));

  // A route between two of the player's buildings is closed.
  const closed = seafarersMatch({
    buildings: [{ ownerId: "a", vertex: origin, kind: "settlement" }],
    ships: [{ ownerId: "a", edge: edges[0] }],
  });
  const far = seaGeometry(closed.board).shipEdges.get(edges[0]);
  closed.buildings.push({ ownerId: "a", vertex: far.from.id === origin ? far.to.id : far.from.id, kind: "settlement" });
  assert.equal(view(closed).shipMoves, undefined);
  assert.equal(act(closed, "a", { type: "moveShip", from: edges[0], to: edges[1] }), false);
});

test("a seven can send the pirate to sea to rob a ship owner and block their ships", (t) => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { origin, edges } = seaRoute(board, 0, 1);
  const { shipEdges, sea } = seaGeometry(board);
  const state = seafarersMatch({
    buildings: [{ ownerId: "b", vertex: origin, kind: "settlement" }],
    ships: [{ ownerId: "b", edge: edges[0] }],
  });
  state.robberPhase = { rollId: state.revision, discards: {}, discardDeadline: null };
  const step = view(state).robberStep;
  assert.equal(step.type, "move");
  assert.ok(step.targets.length > state.board.tiles.length);
  const water = sea.find((hex) => tileEdges(hex).some(({ id }) => id === edges[0]));
  assert.ok(step.targets.some(({ q, r }) => q === water.q && r === water.r));

  randomTesting.source = () => 0;
  t.after(() => { delete randomTesting.source; });
  const robbed = act(state, "a", { type: "moveRobber", target: water });
  assert.deepEqual(robbed.theft, { fromPlayerId: "b", toPlayerId: "a", resource: "brick" });
  assert.deepEqual(state.pirate, water);
  assert.equal(state.robber, null);
  assert.match(state.activityLog.at(-2).message, /moved the pirate/);
  assert.deepEqual(state.robberies, { a: { b: 1 } });

  // b's ship beside the pirate can neither be joined nor sail.
  state.activeSeat = 1;
  state.hands.b.resources = { lumber: 3, wool: 3 };
  const blocked = new Set(tileEdges(water).map(({ id }) => id));
  const bView = view(state, "b");
  assert.ok(bView.options.ship.every((id) => !blocked.has(id)));
  assert.equal(bView.shipMoves, undefined);
  assert.ok(shipEdges.has(edges[0]));
});

test("the pirate also robs a player whose settlement touches its hex, like the robber", (t) => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { origin } = seaRoute(board, 0, 1);
  const state = seafarersMatch({ buildings: [{ ownerId: "b", vertex: origin, kind: "settlement" }] });
  state.robberPhase = { rollId: state.revision, discards: {}, discardDeadline: null };
  const water = seaGeometry(board).sea.find((hex) => tileVertices(hex).some(({ id }) => id === origin));
  randomTesting.source = () => 0;
  t.after(() => { delete randomTesting.source; });
  const robbed = act(state, "a", { type: "moveRobber", target: water });
  assert.deepEqual(robbed.theft, { fromPlayerId: "b", toPlayerId: "a", resource: "brick" });
  assert.deepEqual(state.pirate, water);
});

test("the trade route joins roads and ships only at the player's own buildings", () => {
  const board = createBoard(findBoardLayout("scattered-isles"), () => 0.5);
  const { edges: landEdges } = boardGraph(board);
  const { shipEdges, routeEdges } = seaGeometry(board);
  // A coastal vertex with a land side and a sea-only side.
  const coast = [...landEdges.values()].find((edge) => shipEdges.has(edge.id));
  const vertex = coast.from.id;
  const road = [...landEdges.values()].find((edge) => edge.id !== coast.id && (edge.from.id === vertex || edge.to.id === vertex));
  const ship = [...shipEdges.values()].find((edge) => !landEdges.has(edge.id) && (edge.from.id === vertex || edge.to.id === vertex));
  assert.ok(road && ship);
  const roads = [{ ownerId: "a", edge: road.id }];
  const ships = [{ ownerId: "a", edge: ship.id }];
  assert.equal(playerLongestRoadPath("a", roads, [], routeEdges, undefined, ships).length, 1);
  const harbor = [{ ownerId: "a", vertex, kind: "settlement" }];
  assert.equal(playerLongestRoadPath("a", roads, harbor, routeEdges, undefined, ships).length, 2);
});

test("maps can pick their starting islands, split an island with a desert, and hide sea in fog", () => {
  // Starting islands: setup settlements may go on any island the map names.
  const isles = seafarersMatch({ mapId: "five-isles" });
  isles.setup = { index: 0, vertex: null };
  isles.deadline = 61000;
  const startIslands = new Set(view(isles).options.settlement.map((vertex) => islandAt(isles.board, vertex)));
  assert.deepEqual([...startIslands].sort(), [0, 1, 2, 3, 4]);
  assert.throws(() => createBoard({ ...findBoardLayout("five-isles"), startIslands: [7] }), /missing island: 7/);

  // Desert borders: corners between a desert border and the far side belong to the far side.
  const far = { resource: "grain", island: 1, bonusPoints: 2 };
  const ridgeLayout = { rows: [
    { startQ: 0, tiles: ["sea", "sea", "sea", "sea", "sea", "sea"] },
    { startQ: -1, tiles: ["sea", "lumber", "brick", "desert", far, far, "sea"] },
    { startQ: -1, tiles: ["sea", "wool", "ore", "desert", far, "sea", "pirate"] },
    { startQ: -2, tiles: ["sea", "sea", "sea", "sea", "sea", "sea", "sea"] },
  ] };
  const ridge = seafarersMatch();
  ridge.board = createBoard(ridgeLayout, () => 0.5);
  const borders = ridge.board.islandBorders;
  assert.ok(borders.length);
  for (const border of borders) {
    assert.equal(ridge.board.tiles.find(({ q, r }) => q === border.q && r === border.r).terrain, "desert");
  }
  const farTiles = ridge.board.islands.find(({ id }) => id === 1).tiles;
  const crossing = tileVertices(borders[0]).map(({ id }) => id)
    .find((id) => farTiles.some((tile) => tileVertices(tile).some((corner) => corner.id === id)));
  assert.equal(islandAt(ridge.board, crossing), 1);
  ridge.setup = { index: 0, vertex: null };
  ridge.deadline = 61000;
  const sites = view(ridge).options.settlement;
  assert.ok(sites.length && sites.every((vertex) => islandAt(ridge.board, vertex) === 0));
  ridge.setup = null;
  ridge.homeIslands = { a: [0] };
  ridge.buildings = [{ ownerId: "a", vertex: crossing, kind: "settlement" }];
  assert.equal(scoreBreakdown(ridge, "a", false).islands, 2);
  ridgeLayout.rows[1].tiles[3] = "random";
  assert.throws(() => createBoard(ridgeLayout), /Neighbouring land tiles need the same island/);

  // Hidden sea: some fogged hexes hide open sea, which nobody can tell until it is revealed.
  const fogLayout = {
    rows: [
      { startQ: 0, tiles: ["sea", "sea", "sea", "sea", "sea", "sea"] },
      { startQ: -1, tiles: ["sea", "random", "random", "sea", "random", "random", "sea"] },
      { startQ: -1, tiles: ["sea", "random", "random", "sea", "random", "random", "pirate"] },
      { startQ: -2, tiles: ["sea", "sea", "sea", "sea", "sea", "sea", "sea"] },
    ],
    fog: [{ q: 3, r: 1 }, { q: 4, r: 1 }, { q: 3, r: 2 }, { q: 4, r: 2 }],
    fogSea: 2,
  };
  const fog = seafarersMatch();
  fog.board = createBoard(fogLayout, () => 0.5);
  const hidden = fog.board.tiles.filter(({ sea }) => sea);
  assert.equal(hidden.length, 2);
  assert.ok(hidden.every(({ fogged, productionNumber }) => fogged && productionNumber === undefined));
  assert.ok(view(fog).board.tiles.every((tile) => tile.sea === undefined));
  const [target] = hidden;
  discoverAlong(resolveDefaultGame(fog.settings).policy, fog, "a", tileEdges(target)[0], now);
  assert.ok(!fog.board.tiles.some(({ q, r }) => q === target.q && r === target.r));
  assert.ok(isSeaPosition(fog.board, target));
  assert.ok(fog.board.islands.every(({ tiles }) => !tiles.some(({ q, r }) => q === target.q && r === target.r)));

  // A cell can fix its number, which comes out of the random mix.
  const fixed = { tiles: [[{ type: "land", resource: "grain", number: 6 }, { type: "land" }, { type: "land" }, { type: "pirate" }]] };
  for (let seed = 0; seed < 20; seed += 1) {
    const board = createBoard(fixed);
    assert.deepEqual([board.tiles[0].terrain, board.tiles[0].productionNumber], ["grain", 6]);
  }
  assert.throws(() => createBoard({ tiles: [[{ type: "land", number: 7 }, { type: "pirate" }]] }), /production number/);
});
