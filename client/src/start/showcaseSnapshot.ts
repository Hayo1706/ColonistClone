import type { Board } from "../../../shared/board";
import {
  defaultBankTradeRate, defaultMatchSettings, emptyPlayerAwards, matchConfig,
  type BankTradeRates, type Building, type MatchSnapshot, type Road,
} from "../../../shared/match";
import { cardTypes } from "../../../shared/cards";
import showcase from "./showcaseMatch.json";

// A finished-looking Seafarers match, played by six bots on a map made for the start screen. It has every
// terrain, port and piece the board can draw.
const { board, buildings, roads, ships, robber, pirate, islandBonuses } = showcase as unknown as {
  board: Board;
  buildings: Building[];
  roads: Road[];
  ships: Road[];
  islandBonuses: Record<string, number>;
} & Pick<MatchSnapshot, "robber" | "pirate">;

const perCard = <Value>(value: Value) =>
  Object.fromEntries(cardTypes.map((card) => [card, value])) as Record<(typeof cardTypes)[number], Value>;

const [upgradedPort] = board.boats?.filter(({ resource }) => resource === "ore") ?? [];

export const showcaseSnapshot: MatchSnapshot = {
  type: "snapshot",
  spectator: true,
  board, buildings, roads, ships, robber, pirate, islandBonuses,
  portUpgrades: upgradedPort && [{ q: upgradedPort.q, r: upgradedPort.r, rate: { give: 1, receive: 1 } }],
  players: Array.from({ length: 6 }, (_, seat) => ({
    id: String(seat + 1), name: `Player ${seat + 1}`,
    resourceCount: 0, developmentCount: 0, points: 0, awards: emptyPlayerAwards,
  })),
  yourId: "",
  activePlayerId: null,
  seatCount: 6,
  turn: 0,
  deadline: null,
  serverNow: 0,
  roll: null,
  robberStep: null,
  developmentStep: null,
  developmentAvailability: {},
  allowedActions: {},
  tradeReplyTargets: {},
  tradeOffers: [],
  resourceBank: perCard(0),
  bankTradeRates: perCard([defaultBankTradeRate]) as BankTradeRates,
  revision: 0,
  ready: false,
  setup: null,
  hand: { resources: {}, development: {} },
  supply: matchConfig.supply,
  options: { settlement: [], city: [], castle: [], road: [], ship: [] },
  canBuyDevelopment: false,
  settings: { ...defaultMatchSettings, expansionId: "seafarers" },
  winnerId: null,
};
