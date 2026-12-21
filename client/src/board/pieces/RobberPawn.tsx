import robberUrl from "./art/robber.png";
import "./robber-pawn.css";

export function RobberPawn() {
  return (
    <span className="robber-pawn" aria-hidden="true">
      <img className="robber-pawn-art" src={robberUrl} width={384} height={384} alt="" draggable={false} />
    </span>
  );
}
