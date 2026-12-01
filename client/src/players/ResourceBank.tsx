import { copiesPerResource, resources, resourceTypes } from "../../../shared/board";
import type { ResourceCounts } from "../../../shared/match";
import { terrainIconUrls } from "../board/tileArtwork";
import { CardStack } from "./CardStack";

export function ResourceBank({ counts }: { counts?: ResourceCounts }) {
  return (
    <aside className="resource-bank card-bar" aria-label="Resource bank">
      <h2>Bank</h2>
      <ul className="card-row">
        {resourceTypes.map((resource) => {
          const { label, color } = resources[resource];
          return (
            <CardStack key={resource} label={label} color={color} count={counts?.[resource] ?? copiesPerResource}
              stack={false} showCount scoreboardTooltip animationTarget={`bank-${resource}`}>
              <img src={terrainIconUrls[resource]} alt="" />
            </CardStack>
          );
        })}
      </ul>
    </aside>
  );
}
