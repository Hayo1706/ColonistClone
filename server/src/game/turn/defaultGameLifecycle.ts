import type { MatchPolicy } from "../matchPolicy";
import { isMatchBot } from "../../../../shared/match";
import type { CardEffects } from "../cardEffects";
import { restockGodHands } from "../resources/resourceBank";
import { botActionDelay, playtestBotAction } from "../bots/playtestBots";
import { applyMatchAction } from "./applyMatchAction";
import type { GameplayAction } from "./parseGameplayAction";
import { advanceExpiredDeadlines, emptyHand, nextDeadline, pauseTurn, startOrResumeTurn, type MatchState } from "./turns";

// Longer than any bot's normal pause, so only a deliberate wait counts as stale.
const staleBotWaitMs = 2_500;

function isReady(state: MatchState, connected: ReadonlySet<string>) {
  if (state.awaitingNewGame) return false;
  return state.players.length === state.seatCount &&
    state.players.every(({ id }) => connected.has(id) || isMatchBot(id));
}

function initializePlayer(state: MatchState, playerId: string) {
  state.hands[playerId] ??= emptyHand();
}

export function createDefaultGameLifecycle(policy: MatchPolicy) {
  // The room commits and delivers this timeout transition before applying the command.
  function prepareAction(state: MatchState, playerId: string, action: GameplayAction, now: number, ready: boolean) {
    if (state.awaitingNewGame) return { error: "Create a game before playing." };
    const drafting = policy.hooks.holdsPlay(state);
    const pendingPurchase = state.developmentPurchase;
    const pickingCards = state.developmentChoice;
    const openChoice = state.modeChoices?.[0]?.id;
    const expired = advanceExpiredDeadlines(policy, state, now, ready);
    const handled = !!expired && (
      action.type === "chooseCheat" && drafting && !policy.hooks.holdsPlay(state) ||
      action.type === "chooseDevelopmentPurchase" && pendingPurchase?.playerId === playerId && !!expired.purchase ||
      action.type === "roll" && state.roll?.turn === state.turn ||
      action.type === "discard" && action.rollId === expired.discard?.rollId && !!expired.discard.players[playerId] ||
      action.type === "chooseResources" && !!expired.resourceChoicePayouts ||
      action.type === "chooseDevelopment" && !!pickingCards && !state.developmentChoice ||
      action.type === "answerChoice" && action.id === openChoice && state.modeChoices?.[0]?.id !== openChoice
    );
    return { expired, handled };
  }

  function applyAction(state: MatchState, playerId: string, action: GameplayAction, now: number, revision: number, ready: boolean) {
    // Discards and independent offers can arrive from the same snapshot.
    const independent = action.type === "discard" || action.type === "chooseResources" || action.type === "answerChoice" || action.type === "offerTrade" || action.type === "replyTrade";
    const purchaseInTurn = action.type === "buyDevelopment" && action.purchaseId !== undefined &&
      revision >= state.turnStartRevision;
    const draftPick = action.type === "chooseCheat" && revision >= (state.gameStartRevision ?? 0);
    const validRevision = revision === state.revision || (revision < state.revision && (independent || purchaseInTurn || draftPick));
    const allowed = ready || action.type === "chooseCheat" || action.type === "chooseDevelopmentPurchase" || action.type === "chooseDevelopment" || action.type === "chooseResources" || action.type === "answerChoice" || (action.type === "replyTrade" && action.reply === "decline");
    return allowed && validRevision && applyMatchAction(policy, state, playerId, action, now, revision, ready);
  }

  function connected(state: MatchState, now: number, ready: boolean) {
    const expired = advanceExpiredDeadlines(policy, state, now, ready);
    if (!state.winnerId && ready) startOrResumeTurn(policy, state, now);
    return expired;
  }

  function disconnected(state: MatchState, now: number) {
    const expired = advanceExpiredDeadlines(policy, state, now, false);
    const paused = state.deadline !== null;
    pauseTurn(state, now);
    return { expired, changed: !!expired || paused };
  }

  function alarm(state: MatchState, now: number, ready: boolean) {
    const deadline = nextDeadline(policy, state);
    if (deadline !== null && deadline <= now) {
      const effects = advanceExpiredDeadlines(policy, state, now, ready);
      if (!ready) pauseTurn(state, now);
      return { effects, broadcast: true };
    }
    const pending = state.pendingBotAction;
    const bot = ready && pending && now >= pending.at ? playtestBotAction(policy, state, now) : undefined;
    let effects: CardEffects | false | undefined;
    if (bot && now >= (bot.waitUntil ?? now) &&
        (state.instantBots || pending?.playerId === bot.playerId && pending.type === bot.action.type)) {
      delete state.pendingBotAction;
      effects = applyMatchAction(policy, state, bot.playerId, bot.action, now);
    }
    return { effects: effects || undefined, broadcast: !!effects };
  }

  function prepareSave(state: MatchState, now: number, ready: boolean) {
    policy.hooks.prepareSave(state, now);
    restockGodHands(state);
    const bot = ready ? playtestBotAction(policy, state, now) : undefined;
    const pending = state.pendingBotAction;
    const earliest = Math.max(now, bot?.waitUntil ?? now);
    if (!bot) delete state.pendingBotAction;
    else if (state.instantBots) {
      state.pendingBotAction = { playerId: bot.playerId, type: bot.action.type, at: earliest };
    } else if (pending?.playerId !== bot.playerId || pending.type !== bot.action.type ||
        // A move held back for slower players goes ahead at the usual pace once it no longer has to wait.
        bot.waitUntil === undefined && pending.at > now + staleBotWaitMs) {
      state.pendingBotAction = { playerId: bot.playerId, type: bot.action.type,
        at: Math.max(earliest, now + botActionDelay(state, bot)) };
    }
    return Math.min(nextDeadline(policy, state) ?? Infinity, state.pendingBotAction?.at ?? Infinity);
  }

  return {
    isReady, prepareAction, applyAction, initializePlayer, connected, disconnected,
    resume: (state: MatchState, now: number) => startOrResumeTurn(policy, state, now),
    alarm, prepareSave,
  };
}
