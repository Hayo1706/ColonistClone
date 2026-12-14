import { recordActivity } from "../game/turn/activityLog";
import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../shared/expansions";
import { createBoard } from "../board/createBoard";
import { findBoardLayout, getDefaultBoardLayout } from "../board/findBoardLayout";
import { createMatch, emptyHand, type MatchState } from "../game/turn/turns";
import { botForDraftSlot, defaultMatchSettings, dryStreakThreshold, isMatchBot, matchConfig, portCityOneToOneEnabled, validMatchSettings, validSeatCount, type GameSetupChange, type MatchAction, type MatchPlayer, type MatchSettings } from "../../../shared/match";

export const matchLifetimeMs = 2 * 60 * 60 * 1000;

function validLineup(value: unknown): value is (string | null)[] {
  return Array.isArray(value) && value.length <= matchConfig.maxSeatCount &&
    value.every((id) => id === null || typeof id === "string");
}

function normalizeSettings(settings: unknown): MatchSettings | undefined {
  if (!validMatchSettings(settings)) return;
  const expansionId = settings.expansionId === undefined ? defaultExpansionId : settings.expansionId;
  if (!validExpansionId(expansionId)) return;
  if (settings.mapId !== undefined && !expansions[expansionId].mapIds.includes(settings.mapId)) return;
  const mapId = mapForExpansion(expansionId, settings.mapId);
  const { maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber } = settings;
  return {
    expansionId, ...(expansionId === "port-priority" && { portCityOneToOne: portCityOneToOneEnabled(settings) }),
    maxCards, winningPoints, turnSeconds, mapId, dryStreakRolls: dryStreakThreshold(settings),
    ...(balancedDice !== undefined && { balancedDice }),
    ...(friendlyRobber !== undefined && { friendlyRobber }),
  };
}

export function parseNewGameAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "newGame" && "settings" in command) {
    if (!command.settings || typeof command.settings !== "object") return;
    const settings = normalizeSettings({ turnSeconds: defaultMatchSettings.turnSeconds, ...command.settings });
    if (!settings) return;
    const seatCount = "seatCount" in command ? command.seatCount : undefined;
    if (seatCount !== undefined && !validSeatCount(seatCount)) return;
    const seatPlayerIds = "seatPlayerIds" in command ? command.seatPlayerIds : undefined;
    if (seatPlayerIds !== undefined && (!Array.isArray(seatPlayerIds) || seatPlayerIds.length > matchConfig.maxSeatCount ||
        !seatPlayerIds.every((id) => typeof id === "string"))) return;
    const seatLineup = "seatLineup" in command ? command.seatLineup : undefined;
    if (seatLineup !== undefined && !validLineup(seatLineup)) return;
    const setupRevision = "setupRevision" in command ? command.setupRevision : undefined;
    if (setupRevision !== undefined &&
        (typeof setupRevision !== "number" || !Number.isSafeInteger(setupRevision) || setupRevision < 0)) return;
    const confirmReset = "confirmReset" in command && command.confirmReset === true ? true : undefined;
    return { type: "newGame", seatCount, seatPlayerIds, seatLineup, settings, setupRevision, confirmReset };
  }
}

export function parseGameSetupChange(command: { type: unknown }): MatchAction | undefined {
  if (!("change" in command) || !command.change || typeof command.change !== "object" || Array.isArray(command.change)) return;
  const { settings, seatCount, seatLineup, previewCheats, previewKnights, previewAssignment } = command.change as GameSetupChange;
  if (settings !== undefined && (!settings || typeof settings !== "object" || Array.isArray(settings))) return;
  if (seatCount !== undefined && !validSeatCount(seatCount)) return;
  if (seatLineup !== undefined && !validLineup(seatLineup)) return;
  if (previewCheats !== undefined && typeof previewCheats !== "boolean") return;
  if (previewKnights !== undefined && typeof previewKnights !== "boolean") return;
  if (previewAssignment !== undefined && previewAssignment !== "random" && previewAssignment !== "choose") return;
  return { type: "updateGameSetup", change: { settings, seatCount, seatLineup, previewCheats, previewKnights, previewAssignment } };
}

export function updateGameSetup(state: MatchState, change: GameSetupChange, roster?: MatchPlayer[]) {
  const previous = state.gameSetupDraft ?? {};
  const draft = { ...previous, revision: (previous.revision ?? 0) + 1 };
  if (change.settings) {
    const merged = { ...(previous.settings ?? state.settings), ...change.settings };
    const settings = normalizeSettings(merged);
    if (!settings) return false;
    draft.settings = { ...settings, portCityOneToOne: merged.portCityOneToOne };
  }
  if (change.seatCount !== undefined) draft.seatCount = change.seatCount;
  if (change.seatLineup) {
    const available = new Set([...(roster ?? []), ...state.players.filter(({ id }) => isMatchBot(id))].map(({ id }) => id));
    const ids = new Set<string>();
    for (const id of change.seatLineup) {
      if (id === null) continue;
      const bot = botForDraftSlot(id);
      if ((!available.has(id) && !bot) || ids.has(bot?.id ?? id)) return false;
      ids.add(bot?.id ?? id);
    }
    const previousLineup = previous.seatLineup ?? state.players.map(({ id }) => id);
    const countBots = (lineup: (string | null)[]) => lineup.filter((id) => id !== null && (isMatchBot(id) || botForDraftSlot(id))).length;
    if (change.seatCount === undefined && countBots(change.seatLineup) !== countBots(previousLineup)) delete draft.seatCount;
    draft.seatLineup = change.seatLineup;
  }
  if (change.previewCheats !== undefined) draft.previewCheats = change.previewCheats;
  if (change.previewKnights !== undefined) draft.previewKnights = change.previewKnights;
  if (change.previewAssignment !== undefined) draft.previewAssignment = change.previewAssignment;
  state.gameSetupDraft = draft;
  return true;
}

export function createRoomLobby(godMode = false, playtestBots = false): MatchState {
  return {
    ...createMatch(createBoard(getDefaultBoardLayout())),
    awaitingNewGame: true,
    godMode: godMode || undefined,
    playtestBots: playtestBots || undefined,
    expiresAt: Date.now() + matchLifetimeMs,
  };
}

export function restartMatch(state: MatchState, settings: MatchSettings, seatCount: number, players: MatchPlayer[]) {
  const selectedLayout = settings.mapId === undefined
    ? getDefaultBoardLayout()
    : findBoardLayout(settings.mapId);
  if (!selectedLayout) return;
  const next = createMatch(createBoard(selectedLayout), settings, seatCount);
  next.godMode = state.godMode;
  next.playtestBots = state.playtestBots;
  next.expiresAt = Date.now() + matchLifetimeMs;
  next.revision = state.revision + 1;
  next.gameStartRevision = next.revision;
  next.turnStartRevision = next.revision;
  next.players = state.playtestBots
    ? [...players, ...Array.from({ length: seatCount - players.length }, (_, index) => ({
      id: `playtest-bot-fill-${index + 1}`, name: `Bot ${players.length + index + 1}`,
    }))]
    : players;
  recordActivity(next, "A new game was created.");
  for (const { id } of next.players) {
    next.hands[id] = emptyHand();
    next.lastTradeOfferRevision[id] = state.revision;
  }
  return next;
}
