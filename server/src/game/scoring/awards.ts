import { longestRoadPath } from "../../../../shared/longestRoad";
import { boardGraph } from "../../../../shared/boardGraph";
import { awardMinimums, type PlayerAwards } from "../../../../shared/match";
import type { MatchState } from "../turn/turns";

type AwardProgress = { id: string; longestRoad: number; largestArmy: number };
export type AwardHolders = Record<keyof PlayerAwards, string | null>;

function awardHolder(players: AwardProgress[], award: keyof PlayerAwards, minimum: number, incumbent: string | null) {
  const best = Math.max(0, ...players.map((player) => player[award]));
  if (best < minimum) return null;
  const leaders = players.filter((player) => player[award] === best);
  if (leaders.some(({ id }) => id === incumbent)) return incumbent;
  return leaders.length === 1 ? leaders[0].id : null;
}

function awardProgress(state: MatchState): AwardProgress[] {
  const { edges } = boardGraph(state.board);
  return state.players.map(({ id }) => {
    const roads = state.roads.flatMap(({ ownerId, edge }) => {
      const road = ownerId === id ? edges.get(edge) : undefined;
      return road ? [road] : [];
    });
    const blocked = new Set(state.buildings.filter(({ ownerId }) => ownerId !== id).map(({ vertex }) => vertex));
    return { id, longestRoad: longestRoadPath(roads, blocked).length, largestArmy: state.robberCardsPlayed[id] ?? 0 };
  });
}

export function updateAwardHolders(state: MatchState) {
  const progress = awardProgress(state);
  const { longestRoad, largestArmy } = state.awardHolders;
  state.awardHolders = {
    longestRoad: awardHolder(progress, "longestRoad", awardMinimums.longestRoad, longestRoad),
    largestArmy: awardHolder(progress, "largestArmy", awardMinimums.largestArmy, largestArmy),
  };
}

export function awardsForPlayers(state: MatchState): Map<string, PlayerAwards> {
  return new Map(awardProgress(state).map(({ id, longestRoad, largestArmy }) => [
    id,
    {
      longestRoad: { count: longestRoad, held: id === state.awardHolders.longestRoad },
      largestArmy: { count: largestArmy, held: id === state.awardHolders.largestArmy },
    },
  ]));
}
