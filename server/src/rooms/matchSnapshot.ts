import { tradeReplyTargetsFor, visibleTradeOffers } from "../game/trading";
import { allowedMatchActions } from "../game/turn/allowedMatchActions";
import { visibleBoard } from "../../../shared/board";
import { dryStreakThreshold, emptyPlayerAwards, type MatchPlayer, type MatchSnapshot } from "../../../shared/match";
import { awardsForPlayers } from "../game/scoring/awards";
import { buildOptions, buildSupply } from "../game/building";
import { cardMovementFor, tradeMovementFor, type CardEffects } from "../game/cardEffects";
import { developmentAvailabilityFor, developmentStepFor } from "../game/development";
import { portBenefitsFor } from "../game/ports/portPriority";
import { resourceChoiceFor } from "../game/resources/resourceChoice";
import { resourceBank } from "../game/resources/resourceBank";
import { robberStepFor } from "../game/robber";
import { cardCounts, scoreBreakdown } from "../game/scoring/scoring";
import { emptyHand, setupStep, waitingForTrade, type MatchState } from "../game/turn/turns";

export function matchSnapshotForPlayers(state: MatchState, ready: boolean, serverNow: number,
  connectedPlayers: MatchPlayer[], moveEffects?: CardEffects) {
  const bank = resourceBank(state);
  const awards = awardsForPlayers(state);
  const board = visibleBoard(state.board);

  return (playerId = ""): MatchSnapshot => {
    const spectator = !playerId;
    const effects = spectator ? undefined : moveEffects;
    const build = buildOptions(state, playerId, ready && !state.awaitingNewGame);
    const robberStep = spectator ? null : robberStepFor(state, playerId);
    const developmentStep = spectator ? null : developmentStepFor(state, playerId, bank);
    const developmentAvailability = spectator ? {} : developmentAvailabilityFor(state, playerId, serverNow, ready, bank);
    const ports = portBenefitsFor(state, playerId);
    const resourceChoice = spectator ? undefined : resourceChoiceFor(state, playerId, bank);

    const tradeOffers = spectator ? [] : visibleTradeOffers(state, playerId);
    const allowedActions = spectator ? {} : allowedMatchActions(state, playerId, ready, serverNow, {
      build, robberStep, developmentStep, developmentAvailability, resourceChoice,
    });

    const tradeReplyTargets = spectator ? {} : tradeReplyTargetsFor(state, playerId, ready, serverNow, tradeOffers);
    if (Object.values(tradeReplyTargets).some((targets) => targets?.replies.length)) allowedActions.replyTrade = true;

    return {
      type: "snapshot",
      spectator: spectator || undefined,
      playtestBots: state.playtestBots,
      allowedActions,
      tradeReplyTargets,
      board,
      connectedPlayers,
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
      pausedTurnRemainingMs: state.deadline === null ? state.remainingMs : undefined,
      serverNow,
      roll: state.roll,
      statistics: state.winnerId ? state.statistics : undefined,
      rollCounts: state.winnerId ? state.rollCounts : undefined,
      robber: state.robber,
      robberStep,
      developmentStep,
      developmentAvailability,
      resourceBank: bank,
      tradeOffers,
      cardMovement: cardMovementFor(moveEffects, playerId),
      tradeMovement: tradeMovementFor(effects?.trade, playerId),
      takeAllMovements: effects?.takeAllMovements?.filter(
        ({ fromPlayerId, toPlayerId }) => playerId === fromPlayerId || playerId === toPlayerId,
      ),
      takeTwoCards: effects?.takeTwo?.playerId === playerId ? effects.takeTwo.cards : undefined,
      resourceChoiceCards: effects?.resourceChoicePayouts?.[playerId],
      dryStreak: !spectator && dryStreakThreshold(state.settings) ? state.dryStreaks?.[playerId] ?? 0 : undefined,
      resourceChoice,
      activityLog: state.activityLog ?? [],
      bankTradeRates: ports.rates,
      portUpgrades: ports.upgrades.length ? ports.upgrades : undefined,
      setupPayouts: moveEffects?.setupPayouts,
      discoveryPayouts: moveEffects?.discoveryPayouts,
      gameStarted: moveEffects?.gameStarted,
      revision: state.revision,
      ready,
      awaitingNewGame: state.awaitingNewGame,
      gameSetupDraft: state.gameSetupDraft,
      gameStartRevision: state.gameStartRevision,
      setup: state.awaitingNewGame ? null : setupStep(state),
      seatCount: state.seatCount,
      buildings: state.buildings,
      roads: state.roads,
      settings: state.settings,
      winnerId: state.winnerId,
      hand: spectator ? emptyHand() : state.hands[playerId],
      supply: spectator ? { road: 0, settlement: 0, city: 0 } : buildSupply(state, playerId),
      developmentCardsRemaining: state.deck.length,
      ...build,
      buildPreview: !state.setup && state.players[state.activeSeat]?.id === playerId
        ? buildOptions(state, playerId, ready, undefined, true).options : undefined,
    };
  };
}
