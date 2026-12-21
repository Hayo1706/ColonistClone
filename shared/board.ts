export const resources = {
  lumber: { label: "Lumber", color: "#0c8f3f" },
  brick: { label: "Brick", color: "#da5624" },
  wool: { label: "Wool", color: "#89b40e" },
  grain: { label: "Grain", color: "#ebb414" },
  ore: { label: "Ore", color: "#9ba19c" },
} as const;

export const terrains = {
  ...resources,
  gold: { label: "Gold", color: "#ca9d3e" },
  desert: { label: "Desert", color: "#d4cc8f" },
} as const;

export type Terrain = keyof typeof terrains;
export type Resource = keyof typeof resources;

export const resourceTypes = Object.keys(resources) as Resource[];
export const copiesPerResource = 19;
export const productionNumbers = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] as const;
export type ProductionNumber = (typeof productionNumbers)[number];
const terrainTypes = Object.keys(terrains) as Terrain[];

export function diceCombinations(value: ProductionNumber) {
  return 6 - Math.abs(value - 7);
}

export function resolveTerrain(name: string): Terrain | undefined {
  switch (name) {
    case "wood": return "lumber";
    case "sheep": return "wool";
    case "wheat": return "grain";
    case "iron": return "ore";
    default: return terrainTypes.find((terrain) => terrain === name);
  }
}

export type BoardPosition = {
  q: number;
  r: number;
};

export type BoardTile = BoardPosition & {
  terrain: Terrain;
  productionNumber?: ProductionNumber;
  fogged?: boolean;
  // A fogged hex that hides open sea. Revealing it turns it into water.
  sea?: boolean;
};

export type TradeBoat = BoardPosition & {
  resource: Resource | "any";
  shore: BoardPosition;
  side: number;
};

// The land tiles a map tags with one island id. The main island is 0. Seafarers awards bonusPoints
// for a player's first settlement on an island away from their setup settlements.
export type Island = {
  id: number;
  bonusPoints: number;
  tiles: BoardPosition[];
};

export type Board = {
  tiles: BoardTile[];
  traders: BoardPosition[];
  water?: BoardPosition[];
  boats?: TradeBoat[];
  // Used by Seafarers. pirate is the sea hex where the pirate starts.
  islands?: Island[];
  pirate?: BoardPosition;
  // The islands that may hold setup settlements. Only the main island, 0, when not set.
  startIslands?: number[];
  // Fixed desert tiles that border another island. Their corners belong to the island across them.
  islandBorders?: BoardPosition[];
};

export function startingRobberTile(board: Board): BoardPosition | null {
  const desert = board.tiles.find(({ terrain, fogged }) => terrain === "desert" && !fogged);
  return desert ? { q: desert.q, r: desert.r } : null;
}

export function visibleBoard(board: Board): Board {
  return {
    ...board,
    tiles: board.tiles.map((tile) => tile.fogged
      ? { q: tile.q, r: tile.r, terrain: "desert", fogged: true }
      : tile),
  };
}

export function tileMatchesRoll(tile: BoardTile, total: number, robber: BoardPosition | null) {
  return !tile.fogged && tile.productionNumber === total && !samePosition(tile, robber);
}

export function samePosition(tile: BoardPosition, other: BoardPosition | null) {
  return other !== null && tile.q === other.q && tile.r === other.r;
}
