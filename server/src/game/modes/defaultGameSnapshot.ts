import { tradeLimitsFor, tradeReplyTargetsFor, visibleTradeOffers } from "../trading";
import { allowedMatchActions } from "../turn/allowedMatchActions";
import { visibleBoard } from "../../../../shared/board";
import { costs, emptyPlayerAwards, type MatchPlayer, type MatchSnapshot } from "../../../../shared/match";
import { awardsForPlayers } from "../scoring/awards";
import { buildOptions, buildSupply } from "../building";
import { cardMovementFor, tradeMovementFor, type CardEffects } from "../cardEffects";
import { developmentAvailabilityFor, developmentStepFor } from "../development";
import { rulesForPlayer } from "../playerRules";
import type { MatchPolicy } from "../matchPolicy";
import { resourceChoiceFor } from "../resources/resourceChoice";
import { resourceBank } from "../resources/resourceBank";
import { robberStepFor } from "../robber";
import { islandBonusSites } from "../seafarers/islands";
import { shipMoveOptions } from "../seafarers/ships";
import { cardCounts, scoreBreakdown } from "../scoring/scoring";
import { modeChoiceFor } from "../turn/modeChoices";
import { emptyHand, setupStep, waitingForTrade, type MatchState } from "../turn/turns";

export function projectDefaultGameSnapshot(state: MatchState, ready: boolean, serverNow: number,
  connectedPlayers: MatchPlayer[], policy: MatchPolicy, moveEffects?: CardEffects) {
  const bank = resourceBank(state);
  const awards = awardsForPlayers(state);
  const board = visibleBoard(state.board);

  return (playerId = ""): MatchSnapshot => {
    const spectator = !playerId;
    const effects = spectator ? undefined : moveEffects;
    const rules = rulesForPlayer(state, playerId);
    const build = buildOptions(policy, state, rules, ready && !state.awaitingNewGame);
    const robberStep = spectator ? null : robberStepFor(state, playerId);
    const developmentStep = spectator ? null : developmentStepFor(state, playerId, bank);
    const developmentAvailability = spectator ? {} : developmentAvailabilityFor(policy, state, playerId, serverNow, ready, bank);
    const bankTerms = rules.bankTerms(policy.ports);
    const prices = rules.costs;
    const resourceChoice = spectator ? undefined : resourceChoiceFor(state, playerId, bank);
    const modeChoice = modeChoiceFor(policy, state, playerId);
    const shipMoves = spectator || !state.ships ? undefined : shipMoveOptions(policy, state, rules, ready && !state.awaitingNewGame);

    const tradeOffers = spectator ? [] : visibleTradeOffers(state, playerId);
    const allowedActions = spectator ? {} : allowedMatchActions(policy, state, playerId, ready, serverNow, {
      build, robberStep, developmentStep, developmentAvailability, resourceChoice, modeChoice, shipMoves,
    });

    const tradeReplyTargets = spectator || state.developmentPurchase ? {} : tradeReplyTargetsFor(state, playerId, ready, serverNow, tradeOffers);
    if (Object.values(tradeReplyTargets).some((targets) => targets?.replies.length)) allowedActions.replyTrade = true;

    return {
      type: "snapshot",
      spectator: spectator || undefined,
      ...policy.hooks.snapshot(state, playerId, rules, build, !!allowedActions.build),
      playtestBots: state.playtestBots,
      allowedActions,
      tradeReplyTargets,
      tradeLimits: allowedActions.offerTrade ? tradeLimitsFor(state, playerId) : undefined,
      board,
      connectedPlayers,
      players: state.players.map((player) => {
        const breakdown = scoreBreakdown(state, player.id, player.id === playerId || !!state.winnerId);
        return {
          ...player,
          ...cardCounts(state.hands[player.id]),
          discardLimit: (player.id === playerId ? rules : rulesForPlayer(state, player.id)).discardLimit,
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
      dryStreak: policy.dryStreakFor(state, playerId),
      resourceChoice,
      modeChoice,
      activityLog: state.activityLog ?? [],
      bankTradeRates: bankTerms.rates,
      portUpgrades: bankTerms.upgrades.length ? bankTerms.upgrades : undefined,
      setupPayouts: moveEffects?.setupPayouts,
      discoveryPayouts: moveEffects?.discoveryPayouts,
      gameStarted: moveEffects?.gameStarted,
      revision: state.revision,
      ready,
      awaitingNewGame: state.awaitingNewGame,
      gameSetupDraft: state.gameSetupDraft,
      gameStartRevision: state.gameStartRevision,
      setup: state.awaitingNewGame ? null : setupStep(policy, state),
      seatCount: state.seatCount,
      buildings: state.buildings,
      roads: state.roads,
      ...(state.ships && { ships: state.ships, pirate: state.pirate ?? null, islandBonuses: islandBonusSites(state) }),
      shipMoves: shipMoves && Object.keys(shipMoves).length ? shipMoves : undefined,
      settings: state.settings,
      winnerId: state.winnerId,
      hand: spectator ? emptyHand() : state.hands[playerId],
      ...(!spectator && prices !== costs && { buildCosts: prices }),
      supply: spectator ? { road: 0, settlement: 0, city: 0, castle: 0, ship: 0 } : buildSupply(state, rules),
      developmentPurchaseOptions: state.developmentPurchase?.playerId === playerId ? state.developmentPurchase.options : undefined,
      developmentCardsRemaining: state.deck.length,
      options: build.options,
      canBuyDevelopment: build.canBuyDevelopment,
      buildPreview: !state.setup && state.players[state.activeSeat]?.id === playerId
        ? buildOptions(policy, state, rules, ready, undefined, true).options : undefined,
    };
  };
}
