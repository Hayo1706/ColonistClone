import assert from "node:assert/strict";
import test from "node:test";
import savedMatch from "./fixtures/match.json";
import { createBoard } from "../src/board/createBoard";
import { layoutCells } from "../src/board/boardLayout";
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
  const state = structuredClone(savedMatch);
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
  assert.deepEqual(isles.pirate, { q: 6, r: 2 });

  // Untagged land is the main island, and the pirate cell alone does not limit the sea.
  const small = { islandPoints: { 1: 3 }, map: [["random", "random", "pirate", ""], ["random 1", "", "", ""]] };
  assert.throws(() => createBoard(small), /Neighbouring land tiles need the same island/);
  small.map[1] = ["", "", "", "random 1"];
  const board = createBoard(small);
  assert.deepEqual(board.islands.map(({ id, bonusPoints }) => [id, bonusPoints]), [[0, 0], [1, 3]]);
  assert.ok(seaGeometry(board).sea.length > 1);

  const layout = structuredClone(findBoardLayout("scattered-isles"));
  assert.throws(() => createBoard({ ...layout, islandPoints: { 7: 2 } }), /islandPoints names a missing island: 7/);
  assert.throws(() => createBoard({ ...layout, islandPoints: { 1: -1 } }), /islandPoints must be whole numbers/);
  layout.map[1][0] = "pirate";
  assert.throws(() => createBoard(layout), /only one pirate/);
});

test("maps write each hex as words and report the row of a mistake", () => {
  const cells = layoutCells({ map: [
    ["fog", "fog ore 1 roll 6", "random 2"],
    ["grain roll 8", "port", "any port"],
    ["", "lumber port", "sea"],
  ] });
  assert.deepEqual(cells, [
    { type: "land", terrain: undefined, fog: true, groups: [], island: 0, number: undefined, q: 0, r: 0 },
    { type: "land", terrain: "ore", fog: true, groups: [], island: 1, number: 6, q: 1, r: 0 },
    { type: "land", terrain: undefined, fog: false, groups: [], island: 2, number: undefined, q: 2, r: 0 },
    { type: "land", terrain: "grain", fog: false, groups: [], island: 0, number: 8, q: 0, r: 1 },
    { type: "port", q: 1, r: 1 },
    { type: "port", resource: "any", q: 2, r: 1 },
    { type: "port", resource: "lumber", q: 0, r: 2 },
    { type: "sea", q: 1, r: 2 },
  ]);
  const [grouped] = layoutCells({ groupMinimum: { hills: {}, coast: {} }, map: [["fog ore hills coast 1 roll 6"]] });
  assert.deepEqual(grouped, { type: "land", terrain: "ore", fog: true, groups: ["hills", "coast"], island: 1, number: 6, q: 0, r: 0 });
  assert.throws(() => layoutCells({ groupMinimum: { ore: {} }, map: [["ore"]] }), /A group needs one lowercase word/);
  assert.throws(() => layoutCells({ map: [["sea", "ore"], ["sea"]] }), /Map row 2 has 1 hexes, but row 1 has 2/);
  for (const hex of ["oer", "gold port", "grain roll 7", "desert roll 6", "ore 1 2", " ore", "random hills"]) {
    assert.throws(() => layoutCells({ map: [["sea", "sea"], ["sea", hex]] }), new RegExp(`Unknown hex "${hex}" in map row 2, column 2`));
  }
});

test("groupMinimum places its terrain in the named tiles and keeps them from becoming hidden sea", () => {
  const map = [["random", "random hills", "fog hills", "fog", "random", "pirate"]];
  for (let seed = 0; seed < 20; seed += 1) {
    const { tiles } = createBoard({ groupMinimum: { hills: { gold: 1, ore: 1 } }, fogSea: 1, map });
    assert.deepEqual(tiles.slice(1, 3).map(({ terrain }) => terrain).sort(), ["gold", "ore"]);
    assert.ok(tiles[3].sea);
  }
});

test("fogMinimum places its terrain under the fog", () => {
  const map = [["random", "random", "random", "fog", "fog", "pirate"]];
  for (let seed = 0; seed < 20; seed += 1) {
    const { tiles } = createBoard({ fogMinimum: { gold: 1 }, map });
    assert.equal(tiles.filter(({ terrain, fogged }) => fogged && terrain === "gold").length, 1);
  }
});

test("Seafarers settings normalize and standard games have no ships", () => {
  const settings = parseMatchAction({ type: "newGame", settings: { maxCards: 7, winningPoints: 13, expansionId: "seafarers" } }).settings;
  assert.equal(settings.mapId, "mainland-isles");
  assert.equal(parseMatchAction({ type: "newGame", settings: { ...settings, mapId: "classic" } }), undefined);
  const standard = createMatch(createBoard(findBoardLayout("twin-peaks")));
  assert.equal(standard.ships, undefined);
  const seafarers = createMatch(createBoard(findBoardLayout("twin-peaks")), settings);
  assert.deepEqual(seafarers.ships, []);
  assert.deepEqual(seafarers.pirate, { q: 6, r: 2 });

  const classic = structuredClone(savedMatch);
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

test("a robber with several victims names its hex and waits for the active player's pick", (t) => {
  const state = seafarersMatch({ hands: Object.fromEntries(["a", "b", "c"].map((id) => [id, { resources: { brick: 2 }, development: {} }])) });
  state.players.push({ ...state.players[1], id: "c", name: "C" });
  const [land] = state.board.tiles.filter(({ fogged }) => !fogged);
  const corners = tileVertices(land);
  state.buildings = [
    { ownerId: "b", vertex: corners[0].id, kind: "settlement" },
    { ownerId: "c", vertex: corners[2].id, kind: "city" },
  ];
  state.robberPhase = { rollId: state.revision, discards: {}, discardDeadline: null };
  const tile = { q: land.q, r: land.r };
  assert.ok(act(state, "a", { type: "moveRobber", target: tile }));
  assert.deepEqual(view(state).robberStep, { type: "victim", tile, playerIds: ["b", "c"] });
  assert.equal(view(state).allowedActions.chooseRobberVictim, true);
  assert.deepEqual(view(state, "b").robberStep, { type: "victim", tile, playerIds: [] });
  assert.equal(act(state, "a", { type: "chooseRobberVictim", playerId: "a" }), false);
  randomTesting.source = () => 0;
  t.after(() => { delete randomTesting.source; });
  assert.deepEqual(act(state, "a", { type: "chooseRobberVictim", playerId: "c" }).theft,
    { fromPlayerId: "c", toPlayerId: "a", resource: "brick" });
  assert.equal(state.robberPhase, null);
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
  const ridgeLayout = { islandPoints: { 1: 2 }, map: [
    ["", "sea", "sea", "sea", "sea", "sea", "sea"],
    ["sea", "lumber", "brick", "desert", "grain 1", "grain 1", "sea"],
    ["", "sea", "wool", "ore", "desert", "grain 1", "pirate"],
    ["sea", "sea", "sea", "sea", "sea", "sea", "sea"],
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
  ridgeLayout.map[1][3] = "random";
  assert.throws(() => createBoard(ridgeLayout), /Neighbouring land tiles need the same island/);

  // Hidden sea: some fogged hexes hide open sea, which nobody can tell until it is revealed.
  const fogLayout = {
    fogSea: 2,
    map: [
      ["", "sea", "sea", "sea", "sea", "sea", "sea"],
      ["sea", "random", "random", "sea", "fog", "fog", "sea"],
      ["", "sea", "random", "random", "sea", "fog", "fog"],
      ["sea", "sea", "sea", "sea", "sea", "sea", "pirate"],
    ],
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
  const fixed = { map: [["grain roll 6", "random", "random", "pirate"]] };
  for (let seed = 0; seed < 20; seed += 1) {
    const board = createBoard(fixed);
    assert.deepEqual([board.tiles[0].terrain, board.tiles[0].productionNumber], ["grain", 6]);
  }
});
