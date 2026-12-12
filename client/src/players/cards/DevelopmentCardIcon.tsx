import type { DevelopmentCard } from "../../../../shared/match";
import { RobberPawn } from "../../board/pieces/RobberPawn";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";
import "./development-card-icon.css";

export function DevelopmentCardIcon({ card }: { card: DevelopmentCard }) {
  const className = `development-icon development-icon--${card}`;
  if (card === "guard") return <span className={className} aria-hidden="true"><RobberPawn /></span>;
  if (card === "bonusPoint") return <span className={className} aria-hidden="true"><span className="development-star" /></span>;
  if (card === "roadCrew") return <span className={className} aria-hidden="true"><span className="scoreboard-award-road" /></span>;

  const resources = card === "harvest" ? ["grain", "ore"] as const : ["lumber", "lumber", "lumber"] as const;
  return (
    <span className={className} aria-hidden="true">
      {resources.map((resource, index) => (
        <span className="development-resource" key={index}>
          <img src={terrainIconUrls[resource]} alt="" />
        </span>
      ))}
    </span>
  );
}
