import type { ExpansionId } from "./expansions";
import { resourceTypes, type Board, type BoardPosition, type Resource } from "./board";

export const matchSeatCounts: readonly number[] = [2, 3, 4, 5, 6, 7, 8];
export const matchConfig = {
  seatCount: matchSeatCounts[0],
  maxSeatCount: matchSeatCounts[matchSeatCounts.length - 1],
  robberDiscardMs: 10_000,
  supply: { settlement: 5, city: 4, road: 15 },
};

export function validSeatCount(value: unknown): value is number {
  return typeof value === "number" && matchSeatCounts.includes(value);
}
export const localGodMatchPrefix = "local-god~";

export function validMatchInstance(instance: string) {
  return /^[\w-]{1,128}$/.test(instance) ||
    (instance.startsWith(localGodMatchPrefix) && /^[\w-]{1,110}$/.test(instance.slice(localGodMatchPrefix.length)));
}
export const minTurnSeconds = 10;
export const minSetupTurnSeconds = 30;
export const maxTurnSeconds = 120;
export const defaultMapId = "classic";
export type MatchSettings = { expansionId?: ExpansionId; portCityOneToOne?: boolean; maxCards: number; winningPoints: number; turnSeconds: number; balancedDice?: boolean; friendlyRobber?: boolean; mapId?: string; dryStreakBonus?: boolean; dryStreakRolls?: number };
export const maxDryStreakRolls = 20;
export function dryStreakThreshold(settings: MatchSettings) {
  return settings.dryStreakRolls ?? (settings.dryStreakBonus ? 3 : 0);
}
export const defaultMatchSettings: MatchSettings = {
  maxCards: 7, winningPoints: 10, turnSeconds: 60, balancedDice: false, friendlyRobber: false,
};
export const duelMatchSettings: MatchSettings = { maxCards: 9, winningPoints: 15, turnSeconds: 30, balancedDice: true, friendlyRobber: true };
export const pieterMatchSettings: MatchSettings = {
  ...defaultMatchSettings,
  turnSeconds: 2 * defaultMatchSettings.turnSeconds,
  balancedDice: true,
};
export const tradeResponseMs = 20_000;
export const maxCardLimit = 200;
export const awardPoints = 2;
export const developmentDeckCounts = { guard: 16, roadCrew: 2, harvest: 3, tradeControl: 3, bonusPoint: 6 } as const;
export const maxWinningPoints = matchConfig.supply.settlement + 2 * matchConfig.supply.city + developmentDeckCounts.bonusPoint + 2 * awardPoints;

export function validMatchSettings(value: unknown): value is MatchSettings {
  if (!value || typeof value !== "object" || !("maxCards" in value) || !("winningPoints" in value) ||
      !("turnSeconds" in value)) return false;
  const { maxCards, winningPoints, turnSeconds } = value;
  return typeof maxCards === "number" && Number.isInteger(maxCards) && maxCards >= 1 && maxCards <= maxCardLimit
    && typeof winningPoints === "number" && Number.isInteger(winningPoints) && winningPoints >= 1 && winningPoints <= maxWinningPoints
    && typeof turnSeconds === "number" && Number.isInteger(turnSeconds) && turnSeconds >= minTurnSeconds && turnSeconds <= maxTurnSeconds
    && (!("balancedDice" in value) || typeof value.balancedDice === "boolean")
    && (!("mapId" in value) || value.mapId === undefined || typeof value.mapId === "string")
    && (!("dryStreakBonus" in value) || value.dryStreakBonus === undefined || typeof value.dryStreakBonus === "boolean")
    && (!("dryStreakRolls" in value) || value.dryStreakRolls === undefined ||
      typeof value.dryStreakRolls === "number" && Number.isInteger(value.dryStreakRolls) &&
      value.dryStreakRolls >= 0 && value.dryStreakRolls <= maxDryStreakRolls)
    && (!("portCityOneToOne" in value) || value.portCityOneToOne === undefined || typeof value.portCityOneToOne === "boolean")
    && (!("friendlyRobber" in value) || typeof value.friendlyRobber === "boolean");
}

export const developmentCards = {
  guard: "Move Robber", roadCrew: "Road Building", harvest: "Take Two", tradeControl: "Take All", bonusPoint: "Free Point",
} as const;
export type DevelopmentCard = keyof typeof developmentCards;
export const playableDevelopmentCards = ["guard", "roadCrew", "harvest", "tradeControl"] as const;
export type PlayableDevelopmentCard = typeof playableDevelopmentCards[number];
export type DevelopmentStatus = "ready" | "new" | "used" | "turn" | "waiting" | "noTarget" | "bank";
export type DevelopmentAvailability = Partial<Record<PlayableDevelopmentCard, DevelopmentStatus>>;
export type ResourceDevelopmentCard = Exclude<PlayableDevelopmentCard, "guard" | "roadCrew">;
export type DevelopmentStep =
  | { type: "choose"; card: ResourceDevelopmentCard; required: number }
  | { type: "roads"; remaining: number }
  | { type: "waiting" };
export type ResourceCounts = Partial<Record<Resource, number>>;
export function resourceCount(cards: ResourceCounts) {
  return resourceTypes.reduce((total, resource) => total + (cards[resource] ?? 0), 0);
}
export function canCoverResources(hand: ResourceCounts, cards: ResourceCounts) {
  return resourceTypes.every((resource) => (hand[resource] ?? 0) >= (cards[resource] ?? 0));
}
export type PrivateHand = { resources: ResourceCounts; development: Partial<Record<DevelopmentCard, number>> };
export const bankTradeRate = 4;
export type BankTradeRate = { give: number; receive: number };
export type BankTradeRates = Record<Resource, BankTradeRate[]>;
export type PortUpgrade = BoardPosition & { rate: BankTradeRate };
export const defaultBankTradeRate: BankTradeRate = { give: bankTradeRate, receive: 1 };

function possibleTradeOutputs(paid: number, rates: BankTradeRate[], limit: number) {
  const outputs = Array.from({ length: paid + 1 }, () => new Set<number>());
  outputs[0].add(0);
  for (let count = 1; count <= paid; count += 1) {
    for (const rate of rates) {
      if (count < rate.give) continue;
      for (const output of outputs[count - rate.give]) {
        if (output + rate.receive <= limit) outputs[count].add(output + rate.receive);
      }
    }
  }
  return outputs[paid];
}

export function validBankTrade(give: ResourceCounts, receive: ResourceCounts, bank: ResourceCounts, rates: BankTradeRates) {
  const total = resourceCount(receive);
  if (!total || !canCoverResources(bank, receive)) return false;
  let totals = new Set([0]);
  for (const resource of resourceTypes) {
    // Payments of this resource can only fund cards of other resource types.
    const limit = total - (receive[resource] ?? 0);
    const outputs = possibleTradeOutputs(give[resource] ?? 0, rates[resource], limit);
    const combined = new Set<number>();
    for (const previous of totals) {
      for (const output of outputs) {
        if (previous + output <= total) combined.add(previous + output);
      }
    }
    if (!combined.size) return false;
    totals = combined;
  }
  return totals.has(total);
}

export const maxTradeOffers = 3;
export const tradeReplies = ["accept", "confirm", "decline"] as const;
export type TradeReply = typeof tradeReplies[number];
export type TradeReplyTargets = Partial<Record<number, { replies: TradeReply[]; confirmPlayerIds: string[] }>>;
export type TradeOffer = {
  id: number;
  fromPlayerId: string;
  toPlayerId?: string;
  give: ResourceCounts;
  receive: ResourceCounts;
  responses: Partial<Record<string, "accepted" | "declined">>;
  expiresAt?: number;
};
export type TradeAction =
  | { type: "bankTrade"; give: ResourceCounts; receive: ResourceCounts }
  | { type: "offerTrade"; give: ResourceCounts; receive: ResourceCounts }
  | { type: "replyTrade"; offerId: number; reply: TradeReply; partnerId?: string };

export const buildKinds = ["settlement", "city", "road"] as const;
export type BuildKind = (typeof buildKinds)[number];
export const costs: Record<BuildKind | "development", ResourceCounts> = {
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
  road: { lumber: 1, brick: 1 },
  development: { wool: 1, grain: 1, ore: 1 },
};

export type Building = { ownerId: string; vertex: string; kind: "settlement" | "city" };
export type Road = { ownerId: string; edge: string };
export type BuildOptions = Record<BuildKind, string[]>;
export type Setup = { index: number; total: number; piece: "settlement" | "road" };

export type MatchPlayer = { id: string; name: string; avatar?: string };
type PlayerAward = { count: number; held: boolean };
export type PlayerAwards = { longestRoad: PlayerAward; largestArmy: PlayerAward };
export const awardMinimums = { longestRoad: 5, largestArmy: 3 } as const;
export const emptyPlayerAwards: PlayerAwards = {
  longestRoad: { count: 0, held: false },
  largestArmy: { count: 0, held: false },
};
export type PublicPlayer = MatchPlayer & {
  resourceCount: number;
  developmentCount: number;
  points: number;
  awards: PlayerAwards;
  finalScore?: ScoreBreakdown;
  scoreBreakdown?: ScoreBreakdown;
};
export type ScoreBreakdown = { settlements: number; cities: number; longestRoad: number; largestArmy: number; freePoints: number };
export const scoreCategories: [keyof ScoreBreakdown, string][] = [
  ["settlements", "Settlements"], ["cities", "Cities"], ["longestRoad", "Longest Road"],
  ["largestArmy", "Largest Army"], ["freePoints", "Free Point cards"],
];
export type ResourcePayout = { tile: BoardPosition; playerId: string; count: number };
export type DiceRoll = { dice: [number, number]; total: number; turn: number; payouts?: ResourcePayout[] };
export type RobberStep =
  | { type: "discard"; rollId: number; required: number; playersRemaining: number; deadline: number }
  | { type: "move"; targets: BoardPosition[] }
  | { type: "victim"; playerIds: string[] };
export type ResourceTheft = { fromPlayerId: string; toPlayerId: string; resource: Resource };
export type ResourceTransfer = ResourceTheft & { count: number };
export type TradeMovement = { type: "trade"; otherPlayerId?: string; give: ResourceCounts; receive: ResourceCounts };
export type CardMovement =
  | { type: "theft"; fromPlayerId: string; toPlayerId: string; resource?: Resource }
  | { type: "purchase"; card: DevelopmentCard }
  | { type: "discard"; rollId: number; cards: ResourceCounts; automatic: boolean };
export type MatchActionAvailability = Partial<Record<MatchAction["type"], true>>;

export type ResourceChoiceSource = "dryStreak" | "portPriority" | "portAndGold";

export type ActivityLogMention = { playerId: string; start: number; end: number };
export type ActivityLogEntry = { id: number; message: string; mentions?: ActivityLogMention[] };

export type MatchSnapshot = {
  awaitingNewGame?: true;
  seatCount: number;
  allowedActions: MatchActionAvailability;
  tradeReplyTargets: TradeReplyTargets;
  type: "snapshot";
  board: Board;
  players: PublicPlayer[];
  yourId: string;
  activePlayerId: string | null;
  turn: number;
  deadline: number | null;
  rollDeadline?: number;
  tradePauseMs?: number;
  serverNow: number;
  roll: DiceRoll | null;
  rollCounts?: Record<number, number>;
  robber: BoardPosition | null;
  robberStep: RobberStep | null;
  developmentStep: DevelopmentStep | null;
  developmentAvailability: DevelopmentAvailability;
  resourceBank: Record<Resource, number>;
  tradeOffers: TradeOffer[];
  cardMovement?: CardMovement;
  tradeMovement?: TradeMovement;
  takeAllMovements?: ResourceTransfer[];
  takeTwoCards?: ResourceCounts;
  goldCards?: ResourceCounts;
  dryStreak?: number;
  bankTradeRates: BankTradeRates;
  portUpgrades?: PortUpgrade[];
  activityLog?: ActivityLogEntry[];
  goldChoice?: { id: number; required: number; playerIds: string[]; deadline: number; source?: ResourceChoiceSource };
  setupPayouts?: ResourcePayout[];
  discoveryPayouts?: ResourcePayout[];
  gameStarted?: true;
  revision: number;
  ready: boolean;
  setup: Setup | null;
  buildings: Building[];
  roads: Road[];
  hand: PrivateHand;
  supply: Record<BuildKind, number>;
  options: BuildOptions;
  buildPreview?: BuildOptions;
  canBuyDevelopment: boolean;
  developmentCardsRemaining?: number;
  settings: MatchSettings;
  winnerId: string | null;
};

export type MatchAction = { type: "end" } | { type: "roll" } | { type: "build"; kind: BuildKind; target: string }
  | { type: "buyDevelopment"; purchaseId?: string } | { type: "newGame"; settings: MatchSettings; seatCount?: number }
  | { type: "playDevelopment"; card: PlayableDevelopmentCard } | { type: "chooseDevelopment"; cards: ResourceCounts }
  | { type: "chooseGold"; id: number; cards: ResourceCounts }
  | { type: "discard"; rollId: number; cards: ResourceCounts } | { type: "moveRobber"; target: BoardPosition }
  | { type: "chooseRobberVictim"; playerId: string }
  | TradeAction;

export type MatchCommand =
  | { type: "join"; token: string }
  | (MatchAction & { revision: number });

export type MatchMessage = MatchSnapshot | { type: "error"; message: string };
