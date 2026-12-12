import { copiesPerResource, resourceTypes } from "../../../../shared/board";
import type { ResourceCounts } from "../../../../shared/match";
import { ResourceCardStack } from "../cards/ResourceCardStack";

export function ResourceBank({ counts }: { counts?: ResourceCounts }) {
  return (
    <aside className="resource-bank card-bar" aria-label="Resource bank">
      <h2>Bank</h2>
      <ul className="card-row">
        {resourceTypes.map((resource) => {
          return (
            <ResourceCardStack key={resource} resource={resource} count={counts?.[resource] ?? copiesPerResource}
              stack={false} showCount scoreboardTooltip animationTarget={`bank-${resource}`} />
          );
        })}
      </ul>
    </aside>
  );
}
