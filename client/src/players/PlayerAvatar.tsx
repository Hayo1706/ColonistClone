import type { CSSProperties } from "react";
import type { MatchPlayer } from "../../../shared/match";
import { seatColor } from "../match/seatColors";
import "./player-avatar.css";

export function PlayerAvatar({ player, apiRoot, seat, className }: {
  player: MatchPlayer;
  apiRoot: string;
  seat: number;
  className: string;
}) {
  const { id, name, avatar } = player;
  return (
    <span className={`player-avatar ${className}`} aria-hidden="true"
      style={{ "--avatar-seat-color": seatColor(seat) } as CSSProperties}>
      {Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "?"}
      {avatar && (
        <img key={`${id}/${avatar}`} alt=""
          src={`${apiRoot}/avatar/${encodeURIComponent(id)}/${encodeURIComponent(avatar)}`}
          onError={({ currentTarget }) => { currentTarget.hidden = true; }} />
      )}
    </span>
  );
}
