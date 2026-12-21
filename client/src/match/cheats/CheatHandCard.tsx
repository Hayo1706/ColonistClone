import { resourceText } from "../../players/cards/resourceText";
import { cheatException, cheats } from "../../../../shared/cheats";
import type { MatchSnapshot } from "../../../../shared/match";
import { ScoreboardTooltip } from "../../players/scoreboard/ScoreboardTooltip";
import { CheatIcon } from "./CheatIcon";
import "./cheats.css";

export function CheatHandCard({ offer, completedRounds, cheatReady }: {
  offer: NonNullable<MatchSnapshot["yourCheat"]>;
  completedRounds: number;
  cheatReady: boolean;
}) {
  const { name, detail } = cheats[offer.id];
  const roundsLeft = offer.round === undefined ? undefined : Math.max(0, offer.round - completedRounds);
  const passive = offer.id === "deepPockets" || offer.id === "developmentScout";
  const ready = !passive && cheatReady && !offer.used;
  const inactive = !!offer.used || offer.id !== "deepPockets" && !cheatReady;
  const round = offer.round === undefined ? undefined : `After round ${offer.round}`;
  const exception = cheatException(offer.id);
  const usesLeft = offer.id === "crowdedCorner" && offer.uses ? "1 use left" : undefined;
  const unlocked = offer.id === "tijssensCastle" ? "Castles unlocked" : "Free placement unlocked";
  const status = offer.used ? "Used for this match"
    : ready ? roundsLeft !== undefined ? unlocked : "Cheat ready"
    : roundsLeft !== undefined ? roundsLeft > 0
      ? `${roundsLeft} ${roundsLeft === 1 ? "round" : "rounds"} left`
      : unlocked
    : offer.discardLimit !== undefined ? `Discard limit ${offer.discardLimit}` : usesLeft;

  return (
    <li className="card-stack cheat-hand-card" data-card-target="hand-cheat" tabIndex={0}
      aria-label={name} aria-description={[round && `${round}.`, detail, exception, status].filter(Boolean).join(" ")}>
      <div className="card-face cheat-draft-card cheat-hand-face" data-inactive={inactive || undefined} data-ready={ready || undefined}>
        <CheatIcon id={offer.id} />
      </div>
      <ScoreboardTooltip>
        <strong>{name}</strong>
        <span className="cheat-tooltip-details">
          {round && <b>{round}</b>}
          <span>{resourceText(detail)}</span>
          {exception && <span className="cheat-rule-exception">{exception}</span>}
          {status && <span className="cheat-tooltip-status">{status}</span>}
        </span>
      </ScoreboardTooltip>
    </li>
  );
}
