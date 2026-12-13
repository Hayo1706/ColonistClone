import { useState } from "react";
import { resources, resourceTypes } from "../../../../shared/board";
import { buildKinds, costs, matchConfig, type BuildKind, type MatchSnapshot } from "../../../../shared/match";
import { canAffordMatchBuild, canAffordMatchDevelopment } from "../../match/buildAffordability";
import { BuildingIcon } from "../../board/pieces/BuildingIcon";
import { BuildCost } from "./BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "./buildCostAnchor";
import { developmentCardColor } from "../cards/CardStack";

const labels = { settlement: "Settlement", city: "City", road: "Road", development: "Dev card" };
const colors = { settlement: "#d8bc85", city: "#eed59d", road: "#bd9567", development: developmentCardColor };
type BuildItem = keyof typeof labels;

function costLabel(kind: BuildItem) {
  const cost = costs[kind];
  return resourceTypes.filter((resource) => cost[resource])
    .map((resource) => `${cost[resource]} ${resources[resource].label}`).join(", ");
}

export function BuildSupply({ snapshot, selection, canAct, select, buy }: {
  snapshot?: MatchSnapshot;
  selection?: BuildKind;
  canAct: boolean;
  select: (kind: BuildKind) => void;
  buy: () => void;
}) {
  const [tooltip, setTooltip] = useState<BuildCostAnchor>();
  const freePiece = snapshot?.developmentStep?.type === "roads" ? "road" : snapshot?.setup?.piece;
  const freeLabel = snapshot?.setup ? "" : "Free with Road Building";
  const hideCost = () => setTooltip(undefined);
  const showCost = (kind: BuildItem, card: HTMLElement) => {
    setTooltip(buildCostAnchor(kind, card));
  };

  return (
    <aside className="build-supply card-bar" aria-label="Build and buy">
      <ul className="card-row" onScroll={hideCost}>
        {[...buildKinds, "development" as const].map((kind) => {
          const isDevelopment = kind === "development";
          const enabled = canAct && !!snapshot && (isDevelopment
            ? snapshot.canBuyDevelopment && canAffordMatchDevelopment(snapshot)
            : snapshot.options[kind].length > 0 && canAffordMatchBuild(snapshot, kind));
          const count = isDevelopment ? snapshot?.developmentCardsRemaining : (snapshot?.supply ?? matchConfig.supply)[kind];
          const priceLabel = kind === freePiece ? freeLabel : costLabel(kind);
          const description = `${labels[kind]}${count === undefined ? "" : `, ${count} remaining`}${priceLabel ? `. ${priceLabel}` : ""}`;
          return (
            <li className="build-item" key={kind} tabIndex={enabled ? undefined : 0}
              data-card-target={isDevelopment ? "buy-development" : undefined}
              aria-label={enabled ? undefined : description}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") showCost(kind, event.currentTarget);
              }}
              onPointerLeave={hideCost}
              onFocus={(event) => {
                if (event.target.matches(":focus-visible")) showCost(kind, event.currentTarget);
              }}
              onBlur={hideCost}
              onKeyDown={(event) => { if (event.key === "Escape") hideCost(); }}>
              <button type="button" className="card-face" style={{ backgroundColor: colors[kind] }}
                aria-label={description}
                aria-pressed={isDevelopment ? undefined : selection === kind}
                disabled={!enabled} onClick={isDevelopment ? buy : () => select(kind)}>
                {kind === "settlement" || kind === "city"
                  ? <BuildingIcon kind={kind} />
                  : <span className={`build-symbol--${kind}`} aria-hidden="true">
                      {isDevelopment ? "✦" : ""}
                    </span>}
                {count !== undefined && <span className="card-quantity" aria-hidden="true">{count}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {tooltip && <BuildCost anchor={tooltip} snapshot={snapshot} />}
    </aside>
  );
}
