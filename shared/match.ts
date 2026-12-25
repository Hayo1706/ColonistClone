import { isCheatId, type CheatId, type CheatOffer } from "./cheats";
import type { ExpansionId } from "./expansions";
import type { Board, BoardPosition, Resource } from "./board";
import { cardTypes, type Card } from "./cards";

const matchSeatCounts: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];
export const matchConfig = {
  seatCount: 2,
  minSeatCount: matchSeatCounts[0],
  maxSeatCount: matchSeatCounts[matchSeatCounts.length - 1],
  robberDiscardMs: 10_000,
  supply: { settlement: 5, city: 4, castle: 2, road: 15, ship: 15 },
};

export const localGodMatchPrefix = "local-god~";

export const localBotMatchPrefix = "local-bots~";
export const localGodBotMatchPrefix = localGodMatchPrefix + "bots~";

// Private lobbies opened from a browser. The code in the link names the room.
export const privateRoomPrefix = "web-";
// No 0, 1, I, L or O, which are easy to mix up when a code is read aloud.
export const roomCodeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const roomCodeLength = 8;

export function validRoomCode(code: string) {
  return code.length === roomCodeLength && [...code].every((letter) => roomCodeAlphabet.includes(letter));
}

export const maxPlayerNameLength = 20;

/** Tidies a typed name. Returns an empty string when nothing readable is left. */
export function cleanPlayerName(name: string) {
  // Control and format characters could hide a name or reverse the text around it.
  const visible = name.normalize("NFKC").replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
  return [...visible].slice(0, maxPlayerNameLength).join("").trim();
}

export function validMatchInstance(instance: string) {
  return /^[\w-]{1,128}$/.test(instance) ||
    [localGodMatchPrefix, localBotMatchPrefix, localGodBotMatchPrefix].some((prefix) =>
      instance.startsWith(prefix) && /^[\w-]{1,110}$/.test(instance.slice(prefix.length)));
}
export const minTurnSeconds = 10;
export const minSetupTurnSeconds = 30;
export const defaultMapId = "classic";
export type MatchSettings = { cheatMode?: boolean; enabledCheats?: CheatId[]; separateCheatOffers?: boolean; expansionId?: ExpansionId; portPriority?: boolean; portCityOneToOne?: boolean; maxCards: number; winningPoints: number; turnSeconds: number; balancedDice?: boolean; friendlyRobber?: boolean; mapId?: string; dryStreakRolls?: number; maxSettlements?: number; maxCities?: number; maxRoads?: number; longestRoadPoints?: number; largestArmyPoints?: number };
export type GameSetupDraft = {
  revision?: number;
  settings?: MatchSettings;
  seatLineup?: (string | null)[];
  botDifficulties?: Record<string, BotDifficulty>;
  previewCheats?: boolean;
  previewKnights?: boolean;
  previewAssignment?: "random" | "choose";
};
export type GameSetupChange = Omit<GameSetupDraft, "revision" | "settings" | "botDifficulties"> & {
  botDifficulty?: { botId: string; difficulty: BotDifficulty };
} & (
  | { settings?: Partial<MatchSettings>; replaceSettings?: false }
  | { settings: MatchSettings; replaceSettings: true }
);
export function dryStreakThreshold(settings: MatchSettings) {
  return settings.dryStreakRolls ?? 0;
}
export const defaultMatchSettings: MatchSettings = {
  maxCards: 7, winningPoints: 10, turnSeconds: 60, balancedDice: false, friendlyRobber: false,
};
export const duelMatchSettings: MatchSettings = { maxCards: 9, winningPoints: 14, turnSeconds: 30, balancedDice: true, friendlyRobber: true };
export const pieterMatchSettings: MatchSettings = {
  ...defaultMatchSettings,
  turnSeconds: 2 * defaultMatchSettings.turnSeconds,
  balancedDice: true,
};
export const tradeResponseMs = 20_000;
export const awardPoints = 2;
export const developmentDeckCounts = { guard: 16, roadCrew: 2, harvest: 3, tradeControl: 3, bonusPoint: 6 } as const;
const maxWinningPoints = matchConfig.supply.settlement + 2 * matchConfig.supply.city + developmentDeckCounts.bonusPoint + 2 * awardPoints;

export const matchSettingsBounds = {
  maxCards: { min: 1, max: 200 },
  winningPoints: { min: 1, max: maxWinningPoints },
  turnSeconds: { min: minTurnSeconds, max: 120 },
  dryStreakRolls: { min: 0, max: 20 },
  maxSettlements: { min: 2, max: 4 * matchConfig.supply.settlement },
  maxCities: { min: 0, max: 4 * matchConfig.supply.city },
  maxRoads: { min: 2, max: 4 * matchConfig.supply.road },
  longestRoadPoints: { min: 0, max: 10 },
  largestArmyPoints: { min: 0, max: 10 },
} as const;

export const minEnabledDryStreakRolls = matchSettingsBounds.dryStreakRolls.min + 1;

export function portPriorityEnabled(settings: MatchSettings) {
  return settings.portPriority ?? false;
}

export function portCityOneToOneEnabled(settings: MatchSettings) {
  return settings.portCityOneToOne ?? true;
}

function validSettingNumber(value: unknown, { min, max }: { min: number; max: number }) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export function validMatchSettings(value: unknown): value is MatchSettings {
  if (!value || typeof value !== "object" || !("maxCards" in value) || !("winningPoints" in value) ||
      !("turnSeconds" in value)) return false;
  const { maxCards, winningPoints, turnSeconds } = value;
  return validSettingNumber(maxCards, matchSettingsBounds.maxCards)
    && validSettingNumber(winningPoints, matchSettingsBounds.winningPoints)
    && validSettingNumber(turnSeconds, matchSettingsBounds.turnSeconds)
    && (!("balancedDice" in value) || typeof value.balancedDice === "boolean")
    && (!("mapId" in value) || value.mapId === undefined || typeof value.mapId === "string")
    && (!("dryStreakRolls" in value) || value.dryStreakRolls === undefined ||
      validSettingNumber(value.dryStreakRolls, matchSettingsBounds.dryStreakRolls))
    && (!("portPriority" in value) || value.portPriority === undefined || typeof value.portPriority === "boolean")
    && (!("portCityOneToOne" in value) || value.portCityOneToOne === undefined || typeof value.portCityOneToOne === "boolean")
    && (!("maxSettlements" in value) || value.maxSettlements === undefined ||
      validSettingNumber(value.maxSettlements, matchSettingsBounds.maxSettlements))
    && (!("maxCities" in value) || value.maxCities === undefined ||
      validSettingNumber(value.maxCities, matchSettingsBounds.maxCities))
    && (!("maxRoads" in value) || value.maxRoads === undefined ||
      validSettingNumber(value.maxRoads, matchSettingsBounds.maxRoads))
    && (!("longestRoadPoints" in value) || value.longestRoadPoints === undefined ||
      validSettingNumber(value.longestRoadPoints, matchSettingsBounds.longestRoadPoints))
    && (!("largestArmyPoints" in value) || value.largestArmyPoints === undefined ||
      validSettingNumber(value.largestArmyPoints, matchSettingsBounds.largestArmyPoints))
    && (!("cheatMode" in value) || value.cheatMode === undefined || typeof value.cheatMode === "boolean")
    && (!("separateCheatOffers" in value) || value.separateCheatOffers === undefined || typeof value.separateCheatOffers === "boolean")
    && (!("enabledCheats" in value) || value.enabledCheats === undefined ||
      (Array.isArray(value.enabledCheats) && value.enabledCheats.every(isCheatId) &&
        new Set(value.enabledCheats).size === value.enabledCheats.length))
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
  | { type: "choose"; card: ResourceDevelopmentCard; required: number; deadline?: number }
  | { type: "roads"; remaining: number }
  | { type: "waiting"; deadline?: number };
// Prices, gold and free choices count resources. Hands, trades and discards count any card.
export type ResourceCounts = Partial<Record<Resource, number>>;
export type CardCounts = Partial<Record<Card, number>>;
export function resourceCount(cards: CardCounts) {
  return cardTypes.reduce((total, resource) => total + (cards[resource] ?? 0), 0);
}
export function canCoverResources(hand: CardCounts, cards: CardCounts) {
  return cardTypes.every((resource) => (hand[resource] ?? 0) >= (cards[resource] ?? 0));
}
export function validResourceCounts(value: unknown): value is CardCounts {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, count]) =>
      cardTypes.some((card) => card === key) &&
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
}

export type PrivateHand = { resources: CardCounts; development: Partial<Record<DevelopmentCard, number>> };
export const bankTradeRate = 4;
export type BankTradeRate = { give: number; receive: number };
export type BankTradeRates = Record<Card, BankTradeRate[]>;
export type PortUpgrade = BoardPosition & { rate: BankTradeRate };
export const defaultBankTradeRate: BankTradeRate = { give: bankTradeRate, receive: 1 };

export const maxTradeOffers = 3;
export const tradeReplies = ["accept", "confirm", "decline"] as const;
export type TradeReply = typeof tradeReplies[number];
export type TradeReplyTargets = Partial<Record<number, { replies: TradeReply[]; confirmPlayerIds: string[] }>>;
export type TradeOffer = {
  id: number;
  fromPlayerId: string;
  toPlayerId?: string;
  give: CardCounts;
  receive: CardCounts;
  responses: Partial<Record<string, "accepted" | "declined">>;
  expiresAt: number;
};
export type TradeAction =
  | { type: "bankTrade"; give: CardCounts; receive: CardCounts }
  | { type: "offerTrade"; give: CardCounts; receive: CardCounts }
  | { type: "replyTrade"; offerId: number; reply: TradeReply; partnerId?: string };

export const buildKinds = ["settlement", "city", "castle", "road", "ship"] as const;
export type BuildKind = (typeof buildKinds)[number];
export const costs: Record<BuildKind | "development", ResourceCounts> = {
  settlement: { lumber: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
  // Only Tijssens' Castle unlocks it. See shared/cheats.ts for why this price.
  castle: { brick: 2, grain: 1, ore: 3 },
  road: { lumber: 1, brick: 1 },
  ship: { lumber: 1, wool: 1 },
  development: { wool: 1, grain: 1, ore: 1 },
};


// A castle is a city upgraded by Tijssens' Castle. It scores 3 points and produces 3 per roll.
export type Building = { ownerId: string; vertex: string; kind: "settlement" | "city" | "castle" };
// A castle stays a city piece.
export function isCity({ kind }: Pick<Building, "kind">) {
  return kind === "city" || kind === "castle";
}

// Anything that stands on a corner and belongs to a player.
export type CornerPiece = { ownerId: string; vertex: string };
export type Road = { ownerId: string; edge: string };
export type BuildOptions = Record<BuildKind, string[]>;
type Setup = { index: number; total: number; piece: BuildKind };

// The difficulties players can pick, easiest first.
export const botDifficulties = ["easy", "normal", "hard"] as const;
export type BotDifficulty = typeof botDifficulties[number];
export const defaultBotDifficulty: BotDifficulty = "hard";

export function isBotDifficulty(value: unknown): value is BotDifficulty {
  return botDifficulties.some((difficulty) => difficulty === value);
}

// The next difficulty up, wrapping from the hardest back to the easiest.
export function harderBotDifficulty(current: BotDifficulty): BotDifficulty {
  return botDifficulties[(botDifficulties.indexOf(current) + 1) % botDifficulties.length];
}

// Only bots have a difficulty.
export type MatchPlayer = { id: string; name: string; avatar?: string; difficulty?: BotDifficulty };

// The next game's table. Bots and the host always count as ready.
export type LobbySnapshot = {
  hostId?: string;
  // Who takes over if the host steps down.
  nextHostId?: string;
  players: MatchPlayer[];
  readyIds: string[];
  spectators: MatchPlayer[];
};

export function isMatchBot(id: string) {
  return id.startsWith("playtest-bot-");
}

export function botForDraftSlot(id: string): MatchPlayer | undefined {
  const slot = /^(?:bot:|playtest-bot-)([1-8])$/.exec(id)?.[1];
  if (slot) return { id: `playtest-bot-${slot}`, name: `Bot ${slot}` };
}

type PlayerAward = { count: number; held: boolean };
export type PlayerAwards = { longestRoad: PlayerAward; largestArmy: PlayerAward };
export const awardMinimums = { longestRoad: 5, largestArmy: 3 } as const;
export const emptyPlayerAwards: PlayerAwards = {
  longestRoad: { count: 0, held: false },
  largestArmy: { count: 0, held: false },
};
export type PublicPlayer = MatchPlayer & {
  resourceCount: number;
  discardLimit?: number;
  developmentCount: number;
  points: number;
  awards: PlayerAwards;
  finalScore?: ScoreBreakdown;
  scoreBreakdown?: ScoreBreakdown;
};
// islands is only present in Seafarers games.
export type ScoreBreakdown = { settlements: number; cities: number; longestRoad: number; largestArmy: number; freePoints: number; islands?: number; castles?: number };
export const scoreCategories: [keyof ScoreBreakdown, string][] = [
  ["settlements", "Settlements"], ["cities", "Cities"], ["castles", "Castles"], ["longestRoad", "Longest Road"],
  ["largestArmy", "Largest Army"], ["islands", "Island bonuses"], ["freePoints", "Free Point cards"],
];
export type ResourcePayout = { tile: BoardPosition; playerId: string; card: Card; count: number };
export type DiceRoll = { dice: [number, number]; total: number; turn: number; payouts?: ResourcePayout[] };
export type RobberStep =
  | { type: "discard"; rollId: number; required: number; playersRemaining: number; deadline: number }
  // Targets on sea hexes move the pirate in Seafarers games. The rest move the robber.
  | { type: "move"; targets: BoardPosition[] }
  // The hex the robber or pirate just moved to, and the players beside it who can be robbed.
  | { type: "victim"; tile: BoardPosition; playerIds: string[] };
export type ResourceTheft = { fromPlayerId: string; toPlayerId: string; resource: Card };
export type ResourceTransfer = ResourceTheft & { count: number };
export type TradeMovement = { type: "trade"; otherPlayerId?: string; give: CardCounts; receive: CardCounts };
export type CardMovement =
  | { type: "theft"; fromPlayerId: string; toPlayerId: string; resource?: Card }
  | { type: "purchase"; card: DevelopmentCard }
  | { type: "discard"; rollId: number; cards: CardCounts; automatic: boolean };
export type MatchActionAvailability = Partial<Record<MatchAction["type"], true>>;

export type ResourceChoiceSource = "dryStreak" | "portPriority" | "portAndGold";

export type ActivityLogMention = { playerId: string; start: number; end: number };
// round is set only on the entry that marks the start of that round.
export type ActivityLogEntry = { id: number; message: string; turn?: number; round?: number; mentions?: ActivityLogMention[] };

export type PlayerStatistics = {
  trades: number;
  cardsSent: number;
  cardsReceived: number;
  bankTrades: number;
  produced: number;
  expectedProductionWeight: number;
  developmentPurchases: number;
};

export type MatchStatistics = {
  startedAt?: number;
  finishedAt?: number;
  turnTimeMs: Record<string, number>;
  players: Record<string, PlayerStatistics>;
};

// options is only sent to a player who still has to answer. Its shape belongs to the kind of choice.
export type ModeChoiceSnapshot = { id: number; kind: string; playerIds: string[]; deadline: number | null; options?: unknown };

export type MatchSnapshot = {
  spectator?: true;
  spectatorId?: string;
  playtestBots?: true;
  awaitingNewGame?: true;
  gameSetupDraft?: GameSetupDraft;
  lobby?: LobbySnapshot;
  gameStartRevision?: number;
  seatCount: number;
  allowedActions: MatchActionAvailability;
  tradeReplyTargets: TradeReplyTargets;
  // While the viewer may offer a trade: the most of each resource any one other player holds.
  tradeLimits?: CardCounts;
  type: "snapshot";
  board: Board;
  players: PublicPlayer[];
  connectedPlayers?: MatchPlayer[];
  yourId: string;
  activePlayerId: string | null;
  turn: number;
  deadline: number | null;
  rollDeadline?: number;
  tradePauseMs?: number;
  pausedTurnRemainingMs?: number;
  serverNow: number;
  roll: DiceRoll | null;
  statistics?: MatchStatistics;
  rollCounts?: Record<number, number>;
  robber: BoardPosition | null;
  robberStep: RobberStep | null;
  developmentStep: DevelopmentStep | null;
  developmentAvailability: DevelopmentAvailability;
  resourceBank: Record<Card, number>;
  tradeOffers: TradeOffer[];
  cardMovement?: CardMovement;
  tradeMovement?: TradeMovement;
  takeAllMovements?: ResourceTransfer[];
  takeTwoCards?: ResourceCounts;
  resourceChoiceCards?: ResourceCounts;
  dryStreak?: number;
  bankTradeRates: BankTradeRates;
  portUpgrades?: PortUpgrade[];
  activityLog?: ActivityLogEntry[];
  resourceChoice?: { id: number; required: number; playerIds: string[]; deadline: number; source?: ResourceChoiceSource };
  // The open question from a mode, such as a card that asks other players to choose.
  modeChoice?: ModeChoiceSnapshot;
  setupPayouts?: ResourcePayout[];
  discoveryPayouts?: ResourcePayout[];
  gameStarted?: true;
  revision: number;
  ready: boolean;
  setup: Setup | null;
  buildings: Building[];
  roads: Road[];
  // Seafarers only. The pirate is null until someone first moves it, unless the map places it.
  ships?: Road[];
  pirate?: BoardPosition | null;
  // Your open ships that may sail this turn, each with the sides it may move to.
  shipMoves?: Record<string, string[]>;
  // Seafarers. The vertex of each building that earned an island bonus, with its points.
  islandBonuses?: Record<string, number>;
  hand: PrivateHand;
  buildCosts?: typeof costs;
  supply: Record<BuildKind, number>;
  options: BuildOptions;
  buildPreview?: BuildOptions;
  freeBuildTargets?: Partial<BuildOptions>;
  cheatReady?: true;
  completedRollRounds?: number;
  canBuyDevelopment: boolean;
  developmentCardsRemaining?: number;
  cheatDraft?: { offers: CheatOffer[]; waiting: number; deadline?: number };
  yourCheat?: CheatOffer & { used?: true; uses?: number };
  developmentPurchaseOptions?: DevelopmentCard[];
  settings: MatchSettings;
  winnerId: string | null;
};

export type MatchAction = { type: "end" } | { type: "roll" } | { type: "build"; kind: BuildKind; target: string }
  | { type: "chooseCheat"; cheat: CheatId }
  | { type: "chooseDevelopmentPurchase"; card: DevelopmentCard }
  | { type: "buyDevelopment"; purchaseId?: string }
  | { type: "newGame"; settings: MatchSettings; setupRevision?: number; confirmReset?: true }
  | { type: "setReady"; ready: boolean }
  | { type: "setSpectating"; playerId: string; spectating: boolean }
  | { type: "updateGameSetup"; change: GameSetupChange }
  | { type: "playDevelopment"; card: PlayableDevelopmentCard } | { type: "chooseDevelopment"; cards: ResourceCounts }
  | { type: "chooseResources"; id: number; cards: ResourceCounts }
  | { type: "discard"; rollId: number; cards: CardCounts } | { type: "moveRobber"; target: BoardPosition }
  | { type: "chooseRobberVictim"; playerId: string }
  | { type: "moveShip"; from: string; to: string }
  | { type: "answerChoice"; id: number; answer: unknown }
  | TradeAction;

export type MatchCommand =
  // Browser guests send the name they picked. Discord players use their verified one.
  | { type: "join"; token: string; name?: string }
  | (MatchAction & { revision: number });

export type MatchMessage = MatchSnapshot | { type: "error"; message: string };
