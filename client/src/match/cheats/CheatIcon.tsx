import type { CheatId } from "../../../../shared/cheats";
import quietCity from "./icons/quiet-city.png";
import surpriseSettlement from "./icons/surprise-settlement.png";
import surpriseCity from "./icons/surprise-city.png";
import crowdedCorner from "./icons/crowded-corner.png";
import roadSurvey from "./icons/road-survey.png";
import deepPockets from "./icons/deep-pockets.png";
import developmentScout from "./icons/development-scout.png";
import risingNumbers from "./icons/rising-numbers.png";
import tijssensCastle from "./icons/tijssens-castle.png";

const icons: Record<CheatId, string> = { quietCity, surpriseSettlement, surpriseCity, crowdedCorner, roadSurvey, deepPockets, developmentScout, risingNumbers, tijssensCastle };

export function CheatIcon({ id }: { id: CheatId }) {
  return <img className="cheat-icon" src={icons[id]} alt="" draggable={false} />;
}
