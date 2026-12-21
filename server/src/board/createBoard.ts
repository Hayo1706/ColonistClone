import {
  diceCombinations,
  productionNumbers,
  resolveTerrain,
  resourceTypes,
  type Board,
  type BoardPosition,
  type BoardTile,
  type Terrain,
  type ProductionNumber,
  type TradeBoat,
  type Island,
} from "../../../shared/board";
import { hexLatticeCenter, tileVertices } from "../../../shared/boardGraph";

// island groups land tiles for Seafarers: the main island is 0, which is also the default.
// bonusPoints on any tile of an island sets what a player earns for settling there.
type IslandTags = { island?: number; bonusPoints?: number };
// A land cell can fix its production number instead of drawing one.
type FixedNumber = { number?: number };
type Cell = { labels?: string[] } & (
  | ({ type: "land"; resource?: string; fog?: boolean } & IslandTags & FixedNumber)
  | { type: "ship"; resource?: string }
  // pirate is the sea hex where the pirate starts, as the desert is for the robber.
  | { type: "ocean" | "trader" | "pirate" }
);
type LayoutCell = BoardPosition & Cell;
type LandCell = Extract<LayoutCell, { type: "land" }>;

type ShipSlot = BoardPosition & { resource?: string };

// A rows-format land slot is a resource name, or an object when it carries island tags.
type RowSlot = string | ({ resource: string } & IslandTags & FixedNumber) | null;

export type BoardLayout = {
  name?: string;
  description?: string;
  randomDeserts?: number;
  // Seafarers: the islands players may start on, and how many fogged land slots hide open sea.
  startIslands?: number[];
  fogSea?: number;
  labelModifiers?: Record<string, { minimum?: Partial<Record<string, number>> }>;
} & (
  | { tiles: LayoutCell[] | (Cell | LayoutCell | null)[][] }
  | { rows: { startQ: number; tiles: RowSlot[] }[]; fog?: BoardPosition[]; boats?: ShipSlot[] }
);

function layoutCells(layout: BoardLayout): LayoutCell[] {
  if ("tiles" in layout) {
    const cells: LayoutCell[] = [];
    for (const [r, row] of layout.tiles.entries()) {
      if (!Array.isArray(row)) {
        cells.push(row);
        continue;
      }
      for (const [column, cell] of row.entries()) {
        if (cell === null) continue;
        cells.push("q" in cell ? cell : { ...cell, q: column - Math.floor(r / 2), r });
      }
    }
    return cells;
  }
  const fog = new Set(layout.fog?.map(({ q, r }) => `${q},${r}`));
  const cells = layout.rows.flatMap(({ startQ, tiles }, r) => {
    if (!Number.isInteger(startQ)) throw new Error(`Board row ${r + 1} needs an integer startQ`);
    return tiles.flatMap((slot, offset): LayoutCell[] => {
      if (slot === null) return [];
      const position = { q: startQ + offset, r };
      if (slot === "sea" || slot === "ocean") return [{ ...position, type: "ocean" }];
      if (slot === "trader" || slot === "pirate") return [{ ...position, type: slot }];
      const land = typeof slot === "string" ? { resource: slot } : slot;
      return [{ ...land, ...position, type: "land", fog: fog.delete(`${position.q},${r}`) }];
    });
  });
  if (fog.size) throw new Error(`Fog needs a land tile at (${[...fog][0]})`);
  return cells.concat((layout.boats ?? []).map((boat) => ({ ...boat, type: "ship" })));
}

const sideNeighbors = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];

// Set for the duration of createBoard so a match board comes from the match's seeded stream.
let random: () => number = Math.random;

function shuffle<T>(values: T[]) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

function assignProductionNumbers(tiles: BoardTile[], fixed: ReadonlyMap<BoardTile, ProductionNumber>) {
  const everyLand = shuffle(tiles.filter(({ terrain }) => terrain !== "desert"));
  const land = everyLand.filter((tile) => !fixed.has(tile));
  // Classic has one 2, one 12, and two of each other production number per 18 tiles.
  const rareCount = Math.round(everyLand.length / 18);
  const commonNumbers = productionNumbers.filter((number) => number !== 2 && number !== 12);
  const commonCount = everyLand.length - 2 * rareCount;
  const tokens: ProductionNumber[] = [
    ...Array<ProductionNumber>(rareCount).fill(2),
    ...Array<ProductionNumber>(rareCount).fill(12),
    ...Array.from({ length: Math.floor(commonCount / commonNumbers.length) }, () => commonNumbers).flat(),
    ...shuffle(commonNumbers).slice(0, commonCount % commonNumbers.length),
  ];
  // Fixed numbers take their own token from the mix, or another one when the mix has none left.
  for (const [tile, number] of fixed) {
    tile.productionNumber = number;
    const index = tokens.lastIndexOf(number);
    tokens.splice(index >= 0 ? index : tokens.length - 1, 1);
  }
  const isRedNumber = (number?: ProductionNumber) => number === 6 || number === 8;
  const nextToFixedRed = new Set([...fixed].filter(([, number]) => isRedNumber(number))
    .flatMap(([{ q, r }]) => sideNeighbors.map(([dq, dr]) => `${q + dq},${r + dr}`)));
  const goldCount = land.filter(({ terrain }) => terrain === "gold").length;
  const isDecent = (number: ProductionNumber) => diceCombinations(number) >= 3;
  if (goldCount && !tokens.some(isDecent)) {
    // A very small map can draw only weak common numbers.
    tokens[tokens.length - 1] = random() < 0.5 ? 4 : 10;
  }
  const red = shuffle(tokens.filter((number) => number === 6 || number === 8));
  const ordinary: ProductionNumber[] = shuffle(tokens.filter((number) => number !== 6 && number !== 8));
  // Each color class is an independent set in the hex grid.
  const groups = shuffle([0, 1, 2]).map((color) => land.filter(({ q, r }) =>
    ((q - r) % 3 + 3) % 3 === color && !nextToFixedRed.has(`${q},${r}`)));
  if (goldCount > ordinary.filter(isDecent).length) {
    for (const group of groups) group.sort((a, b) => Number(b.terrain === "gold") - Number(a.terrain === "gold"));
    groups.sort((a, b) => b.filter((tile) => tile.terrain === "gold").length - a.filter((tile) => tile.terrain === "gold").length);
  }
  const redTiles = groups.find((group) => group.length >= red.length) ?? groups.sort((a, b) => b.length - a.length)[0];
  const redSites = new Set(redTiles.slice(0, red.length));
  // Tiny custom maps may have more red tokens than one color class can hold.
  ordinary.push(...red.splice(redSites.size));
  for (const tile of land) {
    if (tile.terrain !== "gold" || redSites.has(tile)) continue;
    const index = ordinary.findIndex(isDecent);
    if (index >= 0) [tile.productionNumber] = ordinary.splice(index, 1);
  }
  for (const tile of land) {
    tile.productionNumber ??= redSites.has(tile) ? red.pop() : ordinary.pop();
  }
  balanceProductionNumbers(land, everyLand);
}

// Swaps only the drawn numbers in land. everyLand also holds fixed numbers, which red tokens avoid.
function balanceProductionNumbers(land: BoardTile[], everyLand: BoardTile[]) {
  const resources = land.filter(({ terrain }) => terrain !== "gold");
  if (!resources.length) return;

  const stats = new Map<Terrain, { count: number; pips: number; strong: number; weak: number }>();
  const totals = { pips: 0, strong: 0, weak: 0 };
  for (const tile of resources) {
    const pips = diceCombinations(tile.productionNumber!);
    const group = stats.get(tile.terrain) ?? { count: 0, pips: 0, strong: 0, weak: 0 };
    group.count += 1;
    group.pips += pips;
    group.strong += Number(pips >= 4);
    group.weak += Number(pips <= 2);
    stats.set(tile.terrain, group);
    totals.pips += pips;
    totals.strong += Number(pips >= 4);
    totals.weak += Number(pips <= 2);
  }
  const average = totals.pips / resources.length;
  const strongShare = totals.strong / resources.length;
  const weakShare = totals.weak / resources.length;
  function score(group: { count: number; pips: number; strong: number; weak: number }, pips = 0, strong = 0, weak = 0) {
    const pipGap = group.pips + pips - group.count * average;
    const strongGap = group.strong + strong - group.count * strongShare;
    const weakGap = group.weak + weak - group.count * weakShare;
    return (pipGap ** 2 + 2 * strongGap ** 2 + 2 * weakGap ** 2) / group.count;
  }

  const byPosition = new Map(everyLand.map((tile) => [`${tile.q},${tile.r}`, tile]));
  const isRed = (number?: ProductionNumber) => number === 6 || number === 8;
  function canMoveRed(tile: BoardTile, from: BoardTile) {
    return sideNeighbors.every(([dq, dr]) => {
      const neighbor = byPosition.get(`${tile.q + dq},${tile.r + dr}`);
      return neighbor === from || !isRed(neighbor?.productionNumber);
    });
  }

  // Swap existing tokens so terrain balance improves without changing the mix.
  for (let pass = 0; pass < 6; pass += 1) {
    let improved = false;
    for (let i = 0; i < resources.length; i += 1) {
      const a = resources[i];
      const groupA = stats.get(a.terrain)!;
      for (let j = i + 1; j < resources.length; j += 1) {
        const b = resources[j];
        if (a.terrain === b.terrain) continue;
        const numberA = a.productionNumber!;
        const numberB = b.productionNumber!;
        const pipsA = diceCombinations(numberA);
        const pipsB = diceCombinations(numberB);
        const pips = pipsB - pipsA;
        if (!pips) continue;
        const strong = Number(pipsB >= 4) - Number(pipsA >= 4);
        const weak = Number(pipsB <= 2) - Number(pipsA <= 2);
        const groupB = stats.get(b.terrain)!;
        const previous = score(groupA) + score(groupB);
        const next = score(groupA, pips, strong, weak) + score(groupB, -pips, -strong, -weak);
        if (next >= previous - 1e-9) continue;
        if (isRed(numberA) && !canMoveRed(b, a) || isRed(numberB) && !canMoveRed(a, b)) continue;

        a.productionNumber = numberB;
        b.productionNumber = numberA;
        groupA.pips += pips;
        groupA.strong += strong;
        groupA.weak += weak;
        groupB.pips -= pips;
        groupB.strong -= strong;
        groupB.weak -= weak;
        improved = true;
      }
    }
    if (!improved) break;
  }
}

function createBoats(slots: ShipSlot[], tiles: BoardTile[], traders: BoardPosition[]): TradeBoat[] {
  const land = new Set(tiles.map(({ q, r }) => `${q},${r}`));
  const occupied = new Set([...land, ...traders.map(({ q, r }) => `${q},${r}`)]);
  const coast = tiles.flatMap((tile) => {
    const corners = tileVertices(tile);
    return sideNeighbors.flatMap(([dq, dr], side) => {
      if (land.has(`${tile.q + dq},${tile.r + dr}`)) return [];
      const a = corners[side];
      const b = corners[(side + 1) % corners.length];
      return [{ shore: { q: tile.q, r: tile.r }, side, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, corners: [a.id, b.id] }];
    });
  });
  const candidates = slots.map((slot) => {
    const center = hexLatticeCenter(slot);
    const distance = ({ x, y }: { x: number; y: number }) =>
      Math.hypot(Math.sqrt(3) * (x - center.x), y - center.y);
    const nearest = Math.min(...coast.map(distance));
    // Lattice distances are twice board units. Keep alternatives within one hex radius of the nearest edge.
    return coast.map((edge) => ({ edge, distance: distance(edge) }))
      .filter(({ distance }) => distance <= nearest + 2)
      .sort((a, b) => a.distance - b.distance);
  });
  type ShoreEdge = (typeof coast)[number];
  const assigned: (ShoreEdge | undefined)[] = slots.map(() => undefined);
  function choose(index: number) {
    let best: ShoreEdge | undefined;
    let fewestConflicts = Infinity;
    for (const { edge } of candidates[index]) {
      let conflicts = 0;
      for (const [otherIndex, other] of assigned.entries()) {
        if (!other || otherIndex === index) continue;
        const q = other.shore.q - edge.shore.q;
        const r = other.shore.r - edge.shore.r;
        if (edge === other) conflicts += 100;
        else if (edge.corners.some((corner) => other.corners.includes(corner))) conflicts += 10;
        else if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= 1) conflicts += 1;
      }
      if (conflicts >= fewestConflicts) continue;
      best = edge;
      fewestConflicts = conflicts;
    }
    assigned[index] = best;
  }
  const order = slots.map((_, index) => index).sort((a, b) => candidates[a].length - candidates[b].length);
  order.forEach(choose);
  // Revisit early picks now that the neighboring harbors have their own bridges.
  order.forEach(choose);

  const bag: TradeBoat["resource"][] = [];

  return slots.map(({ q, r, resource }, index) => {
    const key = `${q},${r}`;
    const bridge = assigned[index];
    if (!Number.isInteger(q) || !Number.isInteger(r) || occupied.has(key) || !bridge) {
      throw new Error(`Trade boat needs a unique sea position and a coastline (${key})`);
    }
    occupied.add(key);
    let trade: TradeBoat["resource"];
    if (resource === undefined || resource === "random") {
      if (!bag.length) bag.push(...resourceTypes, "any");
      [trade] = bag.splice(Math.floor(random() * bag.length), 1);
    } else {
      const terrain = resolveTerrain(resource);
      if (resource === "any") trade = "any";
      else if (terrain && terrain !== "desert" && terrain !== "gold") trade = terrain;
      else throw new Error(`Unknown trade boat resource: ${resource}`);
    }
    const { shore, side } = bridge;
    return { q, r, resource: trade, shore, side };
  });
}

function assignTerrain(layout: BoardLayout, land: LandCell[]) {
  const assigned = new Map<LandCell, Terrain>();
  const random = shuffle(land.filter((cell) => {
    if (cell.resource === undefined || cell.resource === "random") return true;
    const terrain = resolveTerrain(cell.resource);
    if (!terrain) throw new Error(`Unknown land resource at (${cell.q},${cell.r}): ${cell.resource}`);
    assigned.set(cell, terrain);
    return false;
  }));
  const requirements = Object.entries(layout.labelModifiers ?? {}).flatMap(([label, modifiers]) =>
    Object.entries(modifiers.minimum ?? {}).map(([name, count]) => {
      const terrain = resolveTerrain(name);
      if (!terrain || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
        throw new Error(`Invalid minimum for ${label}: ${name}`);
      }
      return { terrain, count, cells: land.filter((cell) => cell.labels?.includes(label)) };
    }));
  const randomDeserts = layout.randomDeserts ?? 0;
  if (!Number.isSafeInteger(randomDeserts) || randomDeserts < 0 || randomDeserts > random.length) {
    throw new Error("randomDeserts must be a whole number between zero and the number of random slots");
  }
  if (randomDeserts) requirements.push({ terrain: "desert", count: randomDeserts, cells: random });

  function meetMinimums(): boolean {
    const pending = requirements.flatMap(({ terrain, count, cells }) => {
      const needed = count - cells.filter((cell) => assigned.get(cell) === terrain).length;
      return needed > 0 ? [{ terrain, needed, options: random.filter((cell) => !assigned.has(cell) && cells.includes(cell)) }] : [];
    });
    if (!pending.length) return true;
    if (pending.some(({ needed, options }) => needed > options.length)) return false;
    pending.sort((a, b) => (a.options.length - a.needed) - (b.options.length - b.needed));
    const { terrain, options } = pending[0];
    const tried = new Set<string>();
    for (const cell of options) {
      // Cells shared by the same requirements are interchangeable for satisfying the minimums.
      const membership = pending.map((requirement) => Number(requirement.options.includes(cell))).join("");
      if (tried.has(membership)) continue;
      tried.add(membership);
      assigned.set(cell, terrain);
      if (meetMinimums()) return true;
      assigned.delete(cell);
    }
    return false;
  }

  if (!meetMinimums()) throw new Error("The map cannot satisfy its terrain minimums");
  const bag: Terrain[] = [];
  for (const cell of random) {
    if (assigned.has(cell)) continue;
    if (!bag.length) bag.push(...shuffle([...resourceTypes]));
    assigned.set(cell, bag.pop()!);
  }
  return assigned;
}

export function createBoard(layout: BoardLayout, draw: () => number = Math.random): Board {
  const previous = random;
  random = draw;
  try {
    return buildBoard(layout);
  } finally {
    random = previous;
  }
}

function buildBoard(layout: BoardLayout): Board {
  const tiles: BoardTile[] = [];
  const traders: BoardPosition[] = [];
  const water: BoardPosition[] = [];
  const ships: ShipSlot[] = [];
  let pirate: BoardPosition | undefined;
  const cells = layoutCells(layout);
  const occupied = new Set<string>();
  const landCells = cells.filter((cell): cell is LandCell => cell.type === "land");
  const hiddenSea = pickHiddenSea(layout, landCells);
  const fixedNumbers = new Map<BoardTile, ProductionNumber>();
  const terrainByCell = assignTerrain(layout, landCells.filter((cell) => !hiddenSea.has(cell)));

  for (const cell of cells) {
    const { q, r, type } = cell;
    const position = { q, r };
    const key = `${q},${r}`;
    const legacyShipOnWater = !("tiles" in layout) && type === "ship" && water.some((sea) => sea.q === q && sea.r === r);
    if (!Number.isInteger(q) || !Number.isInteger(r) || (occupied.has(key) && !legacyShipOnWater)) {
      throw new Error(`Map cells need unique integer coordinates (${key})`);
    }
    occupied.add(key);
    if (type === "ocean") water.push(position);
    else if (type === "pirate") {
      if (pirate) throw new Error(`The map can place only one pirate (${key})`);
      // Listed as water too, so the pirate's hex is drawn and counted as sea.
      pirate = position;
      water.push(position);
    }
    else if (type === "trader") traders.push(position);
    else if (type === "ship") ships.push({ ...position, resource: cell.resource });
    else if (cell.type === "land" && hiddenSea.has(cell)) {
      // Drawn and played as fog until revealed. It produces nothing and belongs to no island.
      tiles.push({ ...position, terrain: "desert", fogged: true, sea: true });
    } else if (cell.type === "land") {
      const terrain = terrainByCell.get(cell)!;
      const number = fixedNumber(cell, terrain);
      const tile: BoardTile = { ...position, terrain, ...(cell.fog ? { fogged: true } : {}) };
      if (number !== undefined) fixedNumbers.set(tile, number);
      tiles.push(tile);
    } else {
      throw new Error(`Unknown cell type at (${key}): ${type}`);
    }
  }

  if (tiles.length === 0 && traders.length === 0) {
    throw new Error("The board layout needs at least one land tile or trader");
  }
  assignProductionNumbers(tiles, fixedNumbers);
  const board: Board = { tiles, traders, water, boats: createBoats(ships, tiles.filter(({ sea }) => !sea), traders) };
  const { islands, borders } = mapIslands(landCells.filter((cell) => !hiddenSea.has(cell)));
  board.islands = islands;
  if (borders.length) board.islandBorders = borders;
  if (layout.startIslands !== undefined) board.startIslands = startIslands(layout.startIslands, islands);
  if (pirate) board.pirate = pirate;
  return board;
}

// A cell's "number" fixes its production token. A slot that draws a random desert drops it.
function fixedNumber(cell: LandCell, terrain: Terrain) {
  if (cell.number === undefined) return undefined;
  if (!productionNumbers.includes(cell.number as ProductionNumber)) {
    throw new Error(`Land number must be a production number from 2 to 12, not 7 (${cell.q},${cell.r})`);
  }
  if (cell.resource === "desert") throw new Error(`A desert cannot have a number (${cell.q},${cell.r})`);
  return terrain === "desert" ? undefined : cell.number as ProductionNumber;
}

// Fog Islands style: some fogged land slots turn out to be open sea. Only random slots qualify, so
// fixed terrain stays where the map puts it.
function pickHiddenSea(layout: BoardLayout, land: LandCell[]) {
  const count = layout.fogSea ?? 0;
  const slots = land.filter((cell) => cell.fog && (cell.resource === undefined || cell.resource === "random") && !cell.labels?.length);
  if (!Number.isSafeInteger(count) || count < 0 || count > slots.length) {
    throw new Error("fogSea must be a whole number between zero and the number of random fogged slots");
  }
  // Maps without hidden sea draw no random numbers here, so their seeded boards stay the same.
  return new Set(count ? shuffle(slots).slice(0, count) : []);
}

function startIslands(ids: unknown, islands: Island[]) {
  if (!Array.isArray(ids) || !ids.length) throw new Error("startIslands must list at least one island");
  for (const id of ids) {
    if (!islands.some((island) => island.id === id)) throw new Error(`startIslands names a missing island: ${id}`);
  }
  return [...new Set(ids as number[])].sort((a, b) => a - b);
}

function islandTag(cell: LandCell, tag: keyof IslandTags, maximum: number) {
  const value = cell[tag];
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error(`Land ${tag} must be a whole number from 0 to ${maximum} (${cell.q},${cell.r})`);
  }
  return value;
}

// Groups land tiles by their island id. Neighbouring tiles must share an island unless one of them
// is a fixed desert, which then borders the other island (Through the Desert style). A corner
// belongs to one island at most, with a border's corners going to the island across it.
function mapIslands(cells: LandCell[]): { islands: Island[]; borders: BoardPosition[] } {
  const islands = new Map<number, Island & { pointsFrom?: LandCell }>();
  const islandOf = new Map<string, number>();
  for (const cell of cells) {
    const id = islandTag(cell, "island", 1000) ?? 0;
    const bonusPoints = islandTag(cell, "bonusPoints", 10);
    const island = islands.get(id) ?? { id, bonusPoints: 0, tiles: [] };
    islands.set(id, island);
    island.tiles.push({ q: cell.q, r: cell.r });
    islandOf.set(`${cell.q},${cell.r}`, id);
    if (bonusPoints === undefined) continue;
    const earlier = island.pointsFrom;
    if (earlier && island.bonusPoints !== bonusPoints) {
      throw new Error(`Island ${id} has two bonusPoints values (${earlier.q},${earlier.r}) and (${cell.q},${cell.r})`);
    }
    island.bonusPoints = bonusPoints;
    island.pointsFrom = cell;
  }
  const deserts = new Set(cells.filter(({ resource }) => resource === "desert").map(({ q, r }) => `${q},${r}`));
  const borders = new Set<string>();
  for (const [key, id] of islandOf) {
    const [q, r] = key.split(",").map(Number);
    for (const [dq, dr] of sideNeighbors) {
      const otherKey = `${q + dq},${r + dr}`;
      const other = islandOf.get(otherKey);
      if (other === undefined || other === id) continue;
      if (deserts.has(key) && deserts.has(otherKey)) {
        throw new Error(`Desert borders of different islands cannot touch (${key}) and (${otherKey})`);
      }
      if (deserts.has(key)) borders.add(key);
      else if (!deserts.has(otherKey)) {
        throw new Error(`Neighbouring land tiles need the same island (${key}) and (${otherKey})`);
      }
    }
  }
  return {
    islands: [...islands.values()]
      .sort((a, b) => a.id - b.id)
      .map(({ id, bonusPoints, tiles }) => ({ id, bonusPoints, tiles })),
    borders: [...borders].map((key) => {
      const [q, r] = key.split(",").map(Number);
      return { q, r };
    }),
  };
}
