import { tradeReplyTargetsFor, visibleTradeOffers } from "../game/trading";
import { allowedMatchActions } from "../game/turn/allowedMatchActions";
import { visibleBoard } from "../../../shared/board";
import { dryStreakThreshold, emptyPlayerAwards, type MatchSnapshot } from "../../../shared/match";
import { awardsForPlayers } from "../game/scoring/awards";
import { buildOptions, buildSupply } from "../game/building";
import { cardMovementFor, tradeMovementFor, type CardEffects } from "../game/cardEffects";
import { developmentAvailabilityFor, developmentStepFor } from "../game/development";
import { portBenefitsFor } from "../game/ports/portPriority";
import { goldChoiceFor } from "../game/resources/gold";
import { resourceBank } from "../game/resources/resourceBank";
import { robberStepFor } from "../game/robber";
import { cardCounts, scoreBreakdown } from "../game/scoring/scoring";
import { setupStep, waitingForTrade, type MatchState } from "../game/turn/turns";

export function matchSnapshotForPlayers(state: MatchState, ready: boolean, serverNow: number, effects?: CardEffects) {
  const bank = resourceBank(state);
  const awards = awardsForPlayers(state);
  const board = visibleBoard(state.board);

  return (playerId: string): MatchSnapshot => {
    const build = buildOptions(state, playerId, ready && !state.awaitingNewGame);
    const robberStep = robberStepFor(state, playerId);
    const developmentStep = developmentStepFor(state, playerId, bank);
    const developmentAvailability = developmentAvailabilityFor(state, playerId, serverNow, ready, bank);
    const ports = portBenefitsFor(state, playerId);
    const goldChoice = goldChoiceFor(state, playerId, bank);

    const tradeOffers = visibleTradeOffers(state, playerId);
    const allowedActions = allowedMatchActions(state, playerId, ready, serverNow, {
      build, robberStep, developmentStep, developmentAvailability, goldChoice,
    });

    const tradeReplyTargets = tradeReplyTargetsFor(state, playerId, ready, serverNow, tradeOffers);
    if (Object.values(tradeReplyTargets).some((targets) => targets?.replies.length)) allowedActions.replyTrade = true;

    return {
      type: "snapshot",
      allowedActions,
      tradeReplyTargets,
      board,
      players: state.players.map((player) => {
        const breakdown = scoreBreakdown(state, player.id, player.id === playerId || !!state.winnerId);
        return {
          ...player,
          ...cardCounts(state.hands[player.id]),
          points: Object.values(breakdown).reduce((total, points) => total + points, 0),
          finalScore: state.winnerId ? breakdown : undefined,
          scoreBreakdown: breakdown,
          awards: awards.get(player.id) ?? emptyPlayerAwards,
        };
      }),
      yourId: playerId,
      activePlayerId: state.players[state.activeSeat]?.id ?? null,
      turn: state.turn,
      deadline: state.deadline,
      rollDeadline: state.rollDeadline,
      tradePauseMs: state.deadline === null && waitingForTrade(state) ? state.remainingMs : undefined,
      serverNow,
      roll: state.roll,
      rollCounts: state.winnerId ? state.rollCounts : undefined,
      robber: state.robber,
      robberStep,
      developmentStep,
      developmentAvailability,
      resourceBank: bank,
      tradeOffers,
      cardMovement: cardMovementFor(effects, playerId),
      tradeMovement: tradeMovementFor(effects?.trade, playerId),
      takeAllMovements: effects?.takeAllMovements?.filter(
        ({ fromPlayerId, toPlayerId }) => playerId === fromPlayerId || playerId === toPlayerId,
      ),
      takeTwoCards: effects?.takeTwo?.playerId === playerId ? effects.takeTwo.cards : undefined,
      goldCards: effects?.goldPayouts?.[playerId],
      dryStreak: dryStreakThreshold(state.settings) ? state.dryStreaks?.[playerId] ?? 0 : undefined,
      goldChoice,
      activityLog: state.activityLog ?? [],
      bankTradeRates: ports.rates,
      portUpgrades: ports.upgrades.length ? ports.upgrades : undefined,
      setupPayouts: effects?.setupPayouts,
      discoveryPayouts: effects?.discoveryPayouts,
      gameStarted: effects?.gameStarted,
      revision: state.revision,
      ready,
      awaitingNewGame: state.awaitingNewGame,
      setup: state.awaitingNewGame ? null : setupStep(state),
      seatCount: state.seatCount,
      buildings: state.buildings,
      roads: state.roads,
      settings: state.settings,
      winnerId: state.winnerId,
      hand: state.hands[playerId],
      supply: buildSupply(state, playerId),
      developmentCardsRemaining: state.deck.length,
      ...build,
      buildPreview: !state.setup && state.players[state.activeSeat]?.id === playerId
        ? buildOptions(state, playerId, ready, undefined, true).options : undefined,
    };
  };
}
