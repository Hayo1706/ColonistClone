import { resources, type Resource } from "../../../../shared/board";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";
import "./inline-resource-card.css";

export function InlineResourceCard({ resource }: { resource: Resource }) {
  const { label, color } = resources[resource];
  return (
    <span className="inline-resource-card" style={{ backgroundColor: color }} title={label}>
      <img src={terrainIconUrls[resource]} alt={label} />
    </span>
  );
}
