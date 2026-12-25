import type { ReactNode } from "react";
import { copiesPerResource } from "../../../../shared/board";
import { cardTypes } from "../../../../shared/cards";
import type { CardCounts } from "../../../../shared/match";
import { ResourceCardStack } from "../cards/ResourceCardStack";

export function ResourceBank({ counts, developmentSupply }: { counts?: CardCounts; developmentSupply: ReactNode }) {
  return (
    <aside className="resource-bank card-bar" aria-label="Resource bank">
      <h2>Bank</h2>
      <ul className="card-row">
        {cardTypes.map((resource) => {
          return (
            <ResourceCardStack key={resource} resource={resource} count={counts?.[resource] ?? copiesPerResource}
              showCount scoreboardTooltip animationTarget={`bank-${resource}`} />
          );
        })}
        {developmentSupply}
      </ul>
    </aside>
  );
}
