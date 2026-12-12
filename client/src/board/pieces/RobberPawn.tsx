import robberUrl from "../rendering/sprites/robber.png";
import "./robber-pawn.css";

export function RobberPawn() {
  return (
    <span className="robber-pawn" aria-hidden="true">
      <img className="robber-pawn-art" src={robberUrl} alt="" draggable={false} />
    </span>
  );
}
