import type { PortRules } from "../ports/portRules";
import { isMatchBot } from "../../../../shared/match";
import type { CardEffects } from "../cardEffects";
import { restockGodHands } from "../resources/resourceBank";
import { botActionDelay, playtestBotAction } from "../playtestBots";
import { applyMatchAction } from "./applyMatchAction";
import type { GameplayAction } from "./parseGameplayAction";
import { advanceExpiredDeadline, emptyHand, nextDeadline, pauseTurn, startOrResumeTurn, type MatchState } from "./turns";

function isReady(state: MatchState, connected: ReadonlySet<string>) {
  if (state.awaitingNewGame) return false;
  return state.players.length === state.seatCount &&
    state.players.every(({ id }) => connected.has(id) || isMatchBot(id));
}

function initializePlayer(state: MatchState, playerId: string) {
  state.hands[playerId] ??= emptyHand();
}

export function createDefaultGameLifecycle(ports: PortRules) {
  // The room commits and delivers this timeout transition before applying the command.
  function prepareAction(state: MatchState, playerId: string, action: GameplayAction, now: number, ready: boolean) {
    if (state.awaitingNewGame) return { error: "Create a game before playing." };
    const expired = advanceExpiredDeadline(ports, state, now, ready);
    const handled = !!expired && (
      action.type === "roll" && state.roll?.turn === state.turn ||
      action.type === "discard" && action.rollId === expired.discard?.rollId && !!expired.discard.players[playerId] ||
      action.type === "chooseResources" && !!expired.resourceChoicePayouts
    );
    return { expired, handled };
  }

  function applyAction(state: MatchState, playerId: string, action: GameplayAction, now: number, revision: number, ready: boolean) {
    // Discards and independent offers can arrive from the same snapshot.
    const independent = action.type === "discard" || action.type === "chooseResources" || action.type === "offerTrade" || action.type === "replyTrade";
    const purchaseInTurn = action.type === "buyDevelopment" && action.purchaseId !== undefined &&
      revision >= state.turnStartRevision;
    const validRevision = revision === state.revision || (revision < state.revision && (independent || purchaseInTurn));
    const allowed = ready || action.type === "chooseResources" || (action.type === "replyTrade" && action.reply === "decline");
    return allowed && validRevision && applyMatchAction(ports, state, playerId, action, now, revision, ready);
  }

  function connected(state: MatchState, now: number, ready: boolean) {
    const expired = advanceExpiredDeadline(ports, state, now, ready);
    if (!state.winnerId && ready) startOrResumeTurn(state, now);
    return expired;
  }

  function disconnected(state: MatchState, now: number) {
    const expired = advanceExpiredDeadline(ports, state, now, false);
    const paused = state.deadline !== null;
    pauseTurn(state, now);
    return { expired, changed: !!expired || paused };
  }

  function alarm(state: MatchState, now: number, ready: boolean, localDevelopment: boolean) {
    const deadline = nextDeadline(state);
    if (deadline !== null && deadline <= now) {
      const effects = advanceExpiredDeadline(ports, state, now, ready);
      if (!ready) pauseTurn(state, now);
      return { effects, broadcast: true };
    }
    const pending = state.pendingBotAction;
    const bot = ready && pending && now >= pending.at ? playtestBotAction(ports, state, now, localDevelopment) : undefined;
    let effects: CardEffects | false | undefined;
    if (bot && (localDevelopment || pending?.playerId === bot.playerId && pending.type === bot.action.type)) {
      delete state.pendingBotAction;
      effects = applyMatchAction(ports, state, bot.playerId, bot.action, now);
    }
    return { effects: effects || undefined, broadcast: !!effects };
  }

  function prepareSave(state: MatchState, now: number, ready: boolean, localDevelopment: boolean) {
    restockGodHands(state);
    const bot = ready ? playtestBotAction(ports, state, now, localDevelopment) : undefined;
    const pending = state.pendingBotAction;
    if (!bot) delete state.pendingBotAction;
    else if (localDevelopment) {
      state.pendingBotAction = { playerId: bot.playerId, type: bot.action.type, at: now };
    } else if (pending?.playerId !== bot.playerId || pending.type !== bot.action.type) {
      state.pendingBotAction = { playerId: bot.playerId, type: bot.action.type, at: now + botActionDelay(bot.action.type) };
    }
    return Math.min(nextDeadline(state) ?? Infinity, state.pendingBotAction?.at ?? Infinity);
  }

  return {
    isReady, prepareAction, applyAction, initializePlayer, connected, disconnected,
    resume: startOrResumeTurn, alarm, prepareSave,
  };
}
