import { resourceText } from "../../players/cards/resourceText";
import { cheatException, cheatIds, cheats as cheatCatalog, type CheatId } from "../../../../shared/cheats";
import { ScoreboardTooltip } from "../../players/scoreboard/ScoreboardTooltip";
import { CheatIcon } from "../cheats/CheatIcon";
import { useId } from "react";
import { cheatRuleText, minEnabledCheats } from "./setupSettings";

export type CheatChange = { cheatMode?: boolean; enabledCheats?: CheatId[]; separateCheatOffers?: boolean };

export function CheatPicker({ enabledCheats, separateCheatOffers, changeCheats }: {
  enabledCheats: CheatId[];
  separateCheatOffers: boolean;
  changeCheats: (update: CheatChange) => void;
}) {
  const name = useId();
  const short = enabledCheats.length < minEnabledCheats;
  return (
    <>
      <div className="cheat-offer-mode" role="radiogroup" aria-label="Cheat choices">
        <label>
          <input type="radio" name={name} checked={!separateCheatOffers}
            onChange={() => changeCheats({ separateCheatOffers: false })} />
          Same choices for everyone
        </label>
        <label>
          <input type="radio" name={name} checked={separateCheatOffers}
            onChange={() => changeCheats({ separateCheatOffers: true })} />
          Own choices per player
        </label>
      </div>
      <p className="game-rules-note">{separateCheatOffers
        ? "Each player picks from their own three random cheats. Offers can overlap."
        : "Everyone picks from the same three random cheats and can pick the same one."}</p>
      <p className="cheat-chip-count" data-short={short || undefined}>
        {enabledCheats.length} of {cheatIds.length} cheats on · at least {minEnabledCheats}
      </p>
      <ul className="cheat-chip-grid" aria-label="Cheats in the draw">
        {cheatIds.map((id) => (
          <li key={id}>
            <label className="cheat-chip">
              <input type="checkbox" checked={enabledCheats.includes(id)} onChange={(event) => {
                const checked = event.currentTarget.checked;
                changeCheats({ enabledCheats: cheatIds.filter((cheat) => cheat === id ? checked : enabledCheats.includes(cheat)) });
              }} />
              <CheatIcon id={id} />
              <span>{cheatCatalog[id].name}</span>
              <ScoreboardTooltip>
                <strong>{cheatCatalog[id].name}</strong>
                <span className="cheat-tooltip-details">
                  <span>{resourceText(cheatCatalog[id].detail)}</span>
                  {cheatException(id) && <span className="cheat-rule-exception">{cheatException(id)}</span>}
                </span>
              </ScoreboardTooltip>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}

export function CheatRuleList() {
  return (
    <ul className="game-rule-cheat-list">
      {cheatIds.map((id) => (
        <li key={id}><strong>{cheatCatalog[id].name}</strong> · {cheatRuleText(id)}</li>
      ))}
    </ul>
  );
}
