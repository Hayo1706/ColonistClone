import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import { resources, resourceTypes } from "../../../../shared/board";
import { costs, type MatchSnapshot } from "../../../../shared/match";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";
import type { BuildCostAnchor } from "./buildCostAnchor";

export function BuildCost({ anchor, snapshot }: { anchor: BuildCostAnchor; snapshot?: MatchSnapshot }) {
  const { kind, x, y } = anchor;
  if (kind === snapshot?.setup?.piece) return null;
  const free = kind === "road" && snapshot?.developmentStep?.type === "roads";
  const message = kind === "development" && snapshot?.developmentCardsRemaining === 0 ? "Development deck is empty"
    : free ? "Free with Road Building" : undefined;
  const cards = resourceTypes.flatMap((resource) => Array.from({ length: costs[kind][resource] ?? 0 }, (_, index) => ({
    resource, index, available: index < (snapshot?.hand.resources[resource] ?? 0),
  })));
  return createPortal(
    <div className="build-cost-tooltip" data-below={anchor.below || undefined} aria-hidden="true"
      style={{ "--cost-anchor": `${x}px`, "--cost-card-count": message ? 3 : cards.length, top: y } as CSSProperties}>
      {message ? <span className="build-cost-free">{message}</span> : (
        <ul className="build-cost-cards">
          {cards.map(({ resource, index, available }) => (
            <li key={`${resource}-${index}`} className={available ? "card-face" : "card-face build-cost-card--missing"}
              style={{ backgroundColor: resources[resource].color }}>
              <img src={terrainIconUrls[resource]} alt="" />
            </li>
          ))}
        </ul>
      )}
    </div>, document.body
  );
}
