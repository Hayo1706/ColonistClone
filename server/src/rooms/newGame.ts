import { recordActivity } from "../game/turn/activityLog";
import { defaultExpansionId, expansions, mapForExpansion, validExpansionId } from "../../../shared/expansions";
import { createBoard } from "../board/createBoard";
import { findBoardLayout, getDefaultBoardLayout } from "../board/findBoardLayout";
import { createMatch, emptyHand, type MatchState } from "../game/turn/turns";
import { defaultMatchSettings, dryStreakThreshold, validMatchSettings, validSeatCount, type MatchAction, type MatchSettings } from "../../../shared/match";

export const matchLifetimeMs = 2 * 60 * 60 * 1000;

export function parseNewGameAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "newGame" && "settings" in command) {
    if (!command.settings || typeof command.settings !== "object") return;
    const settings = { turnSeconds: defaultMatchSettings.turnSeconds, ...command.settings };
    if (!validMatchSettings(settings)) return;
    const seatCount = "seatCount" in command ? command.seatCount : undefined;
    if (seatCount !== undefined && !validSeatCount(seatCount)) return;
    const expansionId = settings.expansionId === undefined ? defaultExpansionId : settings.expansionId;
    if (!validExpansionId(expansionId)) return;
    if (settings.mapId !== undefined && !expansions[expansionId].mapIds.includes(settings.mapId)) return;
    const mapId = mapForExpansion(expansionId, settings.mapId);
    const { maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber } = settings;
    return { type: "newGame", seatCount, settings: {
      expansionId, ...(expansionId === "port-priority" && { portCityOneToOne: settings.portCityOneToOne ?? true }),
      maxCards, winningPoints, turnSeconds, balancedDice, friendlyRobber, mapId, dryStreakRolls: dryStreakThreshold(settings),
    } };
  }
}

export function createRoomLobby(godMode = false): MatchState {
  return {
    ...createMatch(createBoard(getDefaultBoardLayout())),
    awaitingNewGame: true,
    godMode: godMode || undefined,
    expiresAt: Date.now() + matchLifetimeMs,
  };
}

export function restartMatch(state: MatchState, settings: MatchSettings, seatCount: number) {
  const selectedLayout = settings.mapId === undefined
    ? getDefaultBoardLayout()
    : findBoardLayout(settings.mapId);
  if (!selectedLayout) return;
  const next = createMatch(createBoard(selectedLayout), settings, seatCount);
  next.godMode = state.godMode;
  next.expiresAt = Date.now() + matchLifetimeMs;
  next.revision = state.revision + 1;
  next.turnStartRevision = next.revision;
  next.players = state.players;
  recordActivity(next, "A new game was created.");
  for (const { id } of next.players) {
    next.hands[id] = emptyHand();
    next.lastTradeOfferRevision[id] = state.revision;
  }
  return next;
}
