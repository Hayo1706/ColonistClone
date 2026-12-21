import { recordTurnTime } from "../statistics";
import { rulesForPlayer } from "../playerRules";
import { resourceCount, type PrivateHand, type ScoreBreakdown } from "../../../../shared/match";
import { updateAwardHolders } from "./awards";
import type { MatchState } from "../turn/turns";
import { seafarersEnabled } from "../seafarers/seafarersMatch";
import { islandBonusPoints } from "../seafarers/islands";

export function cardCounts(hand: PrivateHand) {
  return {
    resourceCount: resourceCount(hand.resources),
    developmentCount: Object.values(hand.development).reduce((total, count) => total + count, 0),
  };
}

export function scoreBreakdown(state: MatchState, playerId: string, includePrivate: boolean): ScoreBreakdown {
  const rules = rulesForPlayer(state, playerId);
  const points: ScoreBreakdown = { settlements: 0, cities: 0, longestRoad: 0, largestArmy: 0, freePoints: 0 };
  for (const building of state.buildings) {
    if (building.ownerId !== playerId) continue;
    if (building.kind === "castle") points.castles = (points.castles ?? 0) + 3;
    else if (building.kind === "city") points.cities += 2;
    else points.settlements += 1;
  }
  if (state.awardHolders.longestRoad === playerId) points.longestRoad = rules.longestRoadPoints;
  if (state.awardHolders.largestArmy === playerId) points.largestArmy = rules.largestArmyPoints;
  if (includePrivate) points.freePoints = state.hands[playerId].development.bonusPoint ?? 0;
  if (seafarersEnabled(state.settings)) return { ...points, islands: islandBonusPoints(state, playerId) };
  return points;
}

export function score(state: MatchState, playerId: string, includePrivate: boolean) {
  return Object.values(scoreBreakdown(state, playerId, includePrivate)).reduce((sum, points) => sum + points, 0);
}

export function checkVictory(state: MatchState, now: number) {
  updateAwardHolders(state);
  if (state.setup || state.winnerId) return;
  const winner = state.players.find(({ id }) => score(state, id, true) >= state.settings.winningPoints);
  if (!winner) return;
  recordTurnTime(state, now);
  state.winnerId = winner.id;
  if (state.statistics) state.statistics.finishedAt = now;
  state.deadline = null;
  state.robberPhase = null;
  state.developmentChoice = null;
  state.resourceChoicePhase = undefined;
  state.roadBuildingRemaining = undefined;
  state.tradeOffers = [];
}
