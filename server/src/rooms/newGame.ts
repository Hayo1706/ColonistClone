import { enabledCheats } from "../game/cheatMode";
import { recordActivity } from "../game/turn/activityLog";
import { normalizeDefaultGameSettings, resolveDefaultGame } from "../game/modes/defaultGame";
import { createBoard } from "../board/createBoard";
import { findBoardLayout, getDefaultBoardLayout } from "../board/findBoardLayout";
import { createMatch, emptyHand, type MatchState } from "../game/turn/turns";
import { createMatchRandom, nextRandom } from "../game/random";
import { botForDraftSlot, defaultMatchSettings, isBotDifficulty, isMatchBot, matchConfig, type GameSetupChange, type MatchAction, type MatchPlayer, type MatchSettings } from "../../../shared/match";

// A room is deleted this long after its players last did something.
export const matchLifetimeMs = 6 * 60 * 60 * 1000;

function validLineup(value: unknown): value is (string | null)[] {
  return Array.isArray(value) && value.length <= matchConfig.maxSeatCount &&
    value.every((id) => id === null || typeof id === "string");
}

export function parseNewGameAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "newGame" && "settings" in command) {
    if (!command.settings || typeof command.settings !== "object") return;
    const settings = normalizeDefaultGameSettings({ turnSeconds: defaultMatchSettings.turnSeconds, ...command.settings });
    if (!settings || settings.cheatMode && enabledCheats(settings).length < 3) return;
    const setupRevision = "setupRevision" in command ? command.setupRevision : undefined;
    if (setupRevision !== undefined &&
        (typeof setupRevision !== "number" || !Number.isSafeInteger(setupRevision) || setupRevision < 0)) return;
    const confirmReset = "confirmReset" in command && command.confirmReset === true ? true : undefined;
    return { type: "newGame", settings, setupRevision, confirmReset };
  }
}

export function parseGameSetupChange(command: { type: unknown }): MatchAction | undefined {
  if (!("change" in command) || !command.change || typeof command.change !== "object" || Array.isArray(command.change)) return;
  const { settings, replaceSettings, seatLineup, botDifficulty, previewCheats, previewKnights, previewAssignment } = command.change as GameSetupChange;
  if (settings !== undefined && (!settings || typeof settings !== "object" || Array.isArray(settings))) return;
  if (replaceSettings !== undefined && typeof replaceSettings !== "boolean") return;
  if (seatLineup !== undefined && !validLineup(seatLineup)) return;
  if (botDifficulty !== undefined && (!botDifficulty || typeof botDifficulty.botId !== "string" ||
      !isMatchBot(botDifficulty.botId) || !isBotDifficulty(botDifficulty.difficulty))) return;
  if (previewCheats !== undefined && typeof previewCheats !== "boolean") return;
  if (previewKnights !== undefined && typeof previewKnights !== "boolean") return;
  if (previewAssignment !== undefined && previewAssignment !== "random" && previewAssignment !== "choose") return;
  const draftFields = { seatLineup, botDifficulty, previewCheats, previewKnights, previewAssignment };
  if (replaceSettings) {
    if (!settings || !normalizeDefaultGameSettings(settings)) return;
    return { type: "updateGameSetup", change: { ...draftFields, settings, replaceSettings: true } };
  }
  return { type: "updateGameSetup", change: { ...draftFields, settings } };
}

export function updateGameSetup(state: MatchState, change: GameSetupChange, roster?: MatchPlayer[]) {
  const previous = state.gameSetupDraft ?? {};
  const draft = { ...previous, revision: (previous.revision ?? 0) + 1 };
  if (change.settings) {
    // Presets replace settings so optional additions are only included when explicitly enabled.
    const merged = change.replaceSettings ? change.settings : { ...(previous.settings ?? state.settings), ...change.settings };
    const settings = normalizeDefaultGameSettings(merged);
    if (!settings) return false;
    draft.settings = { ...settings, portCityOneToOne: merged.portCityOneToOne };
  }
  if (change.seatLineup) {
    const available = new Set([...(roster ?? []), ...state.players.filter(({ id }) => isMatchBot(id))].map(({ id }) => id));
    const ids = new Set<string>();
    for (const id of change.seatLineup) {
      if (id === null) continue;
      const bot = botForDraftSlot(id);
      if ((!available.has(id) && !bot) || ids.has(bot?.id ?? id)) return false;
      ids.add(bot?.id ?? id);
    }
    draft.seatLineup = change.seatLineup;
  }
  if (change.botDifficulty) {
    const { botId, difficulty } = change.botDifficulty;
    const lineup = draft.seatLineup ?? state.players.map(({ id }) => id);
    if (!lineup.some((id) => id === botId || id !== null && botForDraftSlot(id)?.id === botId)) return false;
    draft.botDifficulties = { ...draft.botDifficulties, [botId]: difficulty };
  }
  if (change.previewCheats !== undefined) draft.previewCheats = change.previewCheats;
  if (change.previewKnights !== undefined) draft.previewKnights = change.previewKnights;
  if (change.previewAssignment !== undefined) draft.previewAssignment = change.previewAssignment;
  state.gameSetupDraft = draft;
  return true;
}

// Only a Worker with LOCAL_MATCHES can set these.
export type DevelopmentOptions = { godMode?: boolean; playtestBots?: boolean; instantBots?: boolean };

export function createRoomLobby({ godMode, playtestBots, instantBots }: DevelopmentOptions = {}): MatchState {
  return {
    ...createMatch(createBoard(getDefaultBoardLayout())),
    awaitingNewGame: true,
    godMode: godMode || undefined,
    playtestBots: playtestBots || undefined,
    instantBots: instantBots || undefined,
    expiresAt: Date.now() + matchLifetimeMs,
  };
}

export function restartMatch(state: MatchState, settings: MatchSettings, seatCount: number, players: MatchPlayer[]) {
  const selectedLayout = settings.mapId === undefined
    ? getDefaultBoardLayout()
    : findBoardLayout(settings.mapId);
  if (!selectedLayout) return;
  // The board, dice, decks, and every later random outcome come from one seed for the whole game.
  const random = createMatchRandom();
  const next = createMatch(createBoard(selectedLayout, () => nextRandom(random)), settings, seatCount, random);
  next.godMode = state.godMode;
  next.playtestBots = state.playtestBots;
  next.instantBots = state.instantBots;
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
  if (!resolveDefaultGame(settings).policy.hooks.start(next, Date.now())) return;
  return next;
}
