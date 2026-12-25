import { type CheatId, type CheatOffer } from "../../../../shared/cheats";
import { tileVertices } from "../../../../shared/boardGraph";
import { boardGraph } from "../../../../shared/boardGraph";
import { botDraw } from "../random";
import type { MatchState } from "../turn/turns";
import { seafarersEnabled } from "../seafarers/seafarersMatch";
import { botProfileFor } from "./botProfiles";

// Share of the board's corners that touch a 6 or 8, which the Quiet City and Surprise City cities avoid.
function highNumberShare(state: MatchState) {
  const { vertices } = boardGraph(state.board);
  const high = new Set(state.board.tiles.filter(({ productionNumber }) => productionNumber === 6 || productionNumber === 8)
    .flatMap((tile) => tileVertices(tile).map(({ id }) => id)));
  return vertices.size ? high.size / vertices.size : 0;
}

// Rough worth of each cheat. The base values follow win rates from simulated four-bot games where every
// bot took a random cheat: the surprise builds, Quiet City and Road Survey won most, Tijssens' Castle least.
export function cheatValue(state: MatchState, offer: CheatOffer) {
  const goal = state.settings.winningPoints;
  // Short games favor cheats that pay early. Long games give a castle time to pay off.
  const early = Math.max(0, 10 - goal) * 0.3;
  const seafarers = seafarersEnabled(state.settings);
  switch (offer.id) {
    case "roadSurvey": return (seafarers ? 5.2 : 6.6) + early * 0.5;
    case "surpriseCity": return 6.5 - ((offer.round ?? 9) - 9) * 0.35 - highNumberShare(state);
    case "surpriseSettlement": return 6.3 - ((offer.round ?? 2) - 2) * 0.4 + early;
    case "developmentScout": return 5;
    case "risingNumbers": return 4.8 + early;
    case "deepPockets": return 4.1 + ((offer.discardLimit ?? state.settings.maxCards) - state.settings.maxCards) * 0.1;
    case "crowdedCorner": return 4.4;
    case "quietCity": return 6.6 - highNumberShare(state) + early;
    // Measured when castles unlocked in round 8 to 12. Open from the start, a castle has more time to pay off.
    case "tijssensCastle": return 4.4 + Math.max(0, goal - 10) * 0.5 - early;
  }
}

// The bot lab measures how strong each cheat is by having every bot take a random one.
let labRandomCheats = false;

export function setLabRandomCheats(random: boolean) {
  labRandomCheats = random;
}

// The cheat a bot takes in the draft.
export function chooseBotCheat(state: MatchState, playerId: string, offers: readonly CheatOffer[]): CheatId {
  const profile = botProfileFor(state, playerId);
  if (!profile.draftsCheats || labRandomCheats) return offers[Math.floor(botDraw(state) * offers.length)].id;
  let best = offers[0];
  let highest = -Infinity;
  for (const offer of offers) {
    const value = cheatValue(state, offer) * (1 + (botDraw(state) - 0.5) * 2 * profile.noise);
    if (value > highest) {
      best = offer;
      highest = value;
    }
  }
  return best.id;
}
