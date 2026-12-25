import {
  productionNumbers,
  resolveTerrain,
  type BoardPosition,
  type ProductionNumber,
  type Resource,
  type Terrain,
} from "../../../shared/board";

type TerrainMinimum = Partial<Record<string, number>>;

export type BoardLayout = {
  name?: string;
  description?: string;
  randomDeserts?: number;
  // The fewest tiles of each terrain on the whole map, among the fogged tiles, and in each named group.
  // Hexes join a group by adding its name, as in "random hills".
  minimum?: TerrainMinimum;
  fogMinimum?: TerrainMinimum;
  groupMinimum?: Record<string, TerrainMinimum>;
  // How many random fogged land tiles hide open sea.
  fogSea?: number;
  // Seafarers: the islands players may start on, and what a player earns for settling on each island.
  startIslands?: number[];
  islandPoints?: Record<string, number>;
  // Rows from top to bottom, all equally long, with one hex per item. Every second row sits half a hex
  // to the right. An empty string leaves the spot open.
  map: string[][];
};

// Land without a terrain draws a random one. The main island is 0.
export type LandCell = BoardPosition & {
  type: "land";
  terrain?: Terrain;
  fog: boolean;
  groups: string[];
  island: number;
  number?: ProductionNumber;
};
// A port without a resource draws a random one.
export type PortCell = BoardPosition & { type: "port"; resource?: Resource | "any" };
// pirate is the sea hex where the pirate starts, as the desert is for the robber.
export type LayoutCell = LandCell | PortCell | (BoardPosition & { type: "sea" | "pirate" | "trader" });

const reservedWords = ["random", "fog", "roll", "port", "any", "sea", "pirate", "trader"];

export function layoutCells({ map, groupMinimum = {} }: BoardLayout): LayoutCell[] {
  const groups = Object.keys(groupMinimum);
  for (const group of groups) {
    if (!/^[a-z]+$/.test(group) || reservedWords.includes(group) || resolveTerrain(group)) {
      throw new Error(`A group needs one lowercase word that has no other meaning on a map: ${group}`);
    }
  }
  return map.flatMap((row, r) => {
    if (row.length !== map[0].length) {
      throw new Error(`Map row ${r + 1} has ${row.length} hexes, but row 1 has ${map[0].length}`);
    }
    return row.flatMap((text, column): LayoutCell[] => {
      if (text === "") return [];
      const cell = readHex(text, groups);
      if (!cell) throw new Error(`Unknown hex "${text}" in map row ${r + 1}, column ${column + 1}`);
      return [{ ...cell, q: column - Math.floor(r / 2), r }];
    });
  });
}

type Unplaced<T> = T extends BoardPosition ? Omit<T, keyof BoardPosition> : never;

function readHex(text: string, groups: string[]): Unplaced<LayoutCell> | undefined {
  if (text === "sea" || text === "pirate" || text === "trader") return { type: text };
  return readPort(text) ?? readLand(text, groups);
}

// "port", "any port", or "lumber port".
function readPort(text: string): Unplaced<PortCell> | undefined {
  if (text === "port") return { type: "port" };
  const name = /^(\w+) port$/.exec(text)?.[1];
  if (name === undefined) return undefined;
  if (name === "any") return { type: "port", resource: "any" };
  const resource = resolveTerrain(name);
  return resource && resource !== "gold" && resource !== "desert" ? { type: "port", resource } : undefined;
}

// "ore", "random", or "fog", then any groups, island, and fixed number, as in "fog ore hills 1 roll 6".
function readLand(text: string, groups: string[]): Unplaced<LandCell> | undefined {
  const match = /^([a-z]+(?: [a-z]+)*?)(?: (\d+))?(?: roll (\d+))?$/.exec(text);
  if (!match) return undefined;
  const [, land, island, roll] = match;
  const words = land.split(" ");
  const fog = words[0] === "fog";
  if (fog) words.shift();
  const terrain = resolveTerrain(words[0] ?? "");
  if (terrain || words[0] === "random") words.shift();
  else if (!fog) return undefined;
  if (!words.every((word) => groups.includes(word))) return undefined;
  const number = productionNumbers.find((value) => value === Number(roll));
  // Only 2 to 12 without 7 can be rolled for a tile, and a desert has no number.
  if (roll !== undefined && (!number || terrain === "desert")) return undefined;
  return { type: "land", terrain, fog, groups: words, island: Number(island ?? 0), number };
}
