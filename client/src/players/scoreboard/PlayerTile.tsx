import type { ReactNode } from "react";
import { emptyPlayerAwards, type PublicPlayer } from "../../../../shared/match";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import { developmentCardColor, resourceBackColor } from "../cards/CardStack";
import { PlayerName } from "../PlayerName";
import { awardCards } from "./awardCards";

function TileCount({ label, count, color, target, dim, children }: {
  label: string;
  count: number;
  color: string;
  target?: string;
  dim?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className="player-tile-count" data-card-target={target} data-dim={dim || undefined}>
      <span className="card-face" style={{ backgroundColor: color }} aria-hidden="true">{children}</span>
      <span className="player-tile-label">{label}: </span>{count}
    </span>
  );
}

/** A player on a phone: the name and points above the four counts. Pressing it opens the details. */
export function PlayerTile({ player, seat, own, active, timer, open, toggle }: {
  player: PublicPlayer;
  seat: number;
  own: boolean;
  active: boolean;
  timer?: ReactNode;
  open: boolean;
  toggle: (button: HTMLButtonElement) => void;
}) {
  const { id, name, points, resourceCount, developmentCount, awards = emptyPlayerAwards } = player;
  return (
    <li className="player-tile" data-points-player={id} data-seat-active={active || undefined}
      aria-current={own ? "true" : undefined}>
      <button type="button" aria-expanded={open} aria-controls={open ? `points-breakdown-${id}` : undefined}
        onClick={({ currentTarget }) => toggle(currentTarget)}>
        <span className="player-tile-name"><PlayerName name={own ? "You" : name} seat={seat} /></span>
        <b className="player-tile-points">{points}<span className="player-tile-label"> victory points</span></b>
        <span className="player-tile-counts">
          <TileCount label="Resources" count={resourceCount} color={resourceBackColor}
            target={own ? undefined : `player-${id}-resources`} />
          <TileCount label="Development" count={developmentCount} color={developmentCardColor} />
          {awardCards.map(({ key, label, color }) => (
            <TileCount key={key} label={label} count={awards[key].count} color={color}
              target={`award-${id}-${key}`} dim={!awards[key].held}>
              {key === "longestRoad" ? <span className="scoreboard-award-road" /> : <RobberPawn />}
            </TileCount>
          ))}
        </span>
      </button>
      {active && timer && <span className="player-tile-timer">{timer}</span>}
    </li>
  );
}
