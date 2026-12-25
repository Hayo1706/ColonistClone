import { cardKinds, type Card } from "../../../../shared/cards";
import { cardIconUrls } from "./cardArtwork";
import "./inline-resource-card.css";

export function InlineResourceCard({ resource }: { resource: Card }) {
  const { label, color } = cardKinds[resource];
  return (
    <span className="inline-resource-card" style={{ backgroundColor: color }} title={label}>
      <img src={cardIconUrls[resource]} alt={label} />
    </span>
  );
}
