import { useEffect, useState } from "react";
import { resources, resourceTypes } from "../../../../shared/board";
import { buildKinds, costs, matchConfig, type BuildKind, type MatchSnapshot } from "../../../../shared/match";
import { BuildingIcon } from "../../board/pieces/BuildingIcon";
import { ShipIcon } from "../../board/pieces/ShipIcon";
import { BuildCost } from "./BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "./buildCostAnchor";
import { developmentCardColor } from "../cards/CardStack";
import { useCardTapPreview } from "../cards/useCardTapPreview";
import { ScoreboardTooltip } from "../scoreboard/ScoreboardTooltip";

const labels = { settlement: "Settlement", city: "City", castle: "Castle", road: "Road", ship: "Ship", development: "Dev card" };
const colors = { settlement: "#d8bc85", city: "#eed59d", castle: "#c9b8a0", road: "#bd9567", ship: "#9fc3d6", development: developmentCardColor };
type BuildItem = keyof typeof labels;

function costLabel(cost: typeof costs[BuildItem]) {
  return resourceTypes.filter((resource) => cost[resource])
    .map((resource) => `${cost[resource]} ${resources[resource].label}`).join(", ");
}

function SupplyCard({ kind, snapshot, count, enabled, selected, activate, animationTarget, showStock = false }: {
  kind: BuildItem;
  snapshot?: MatchSnapshot;
  count?: number;
  enabled: boolean;
  selected?: boolean;
  activate: () => void;
  animationTarget?: string;
  showStock?: boolean;
}) {
  const [tooltip, setTooltip] = useState<BuildCostAnchor>();
  const development = kind === "development";
  // A setup road may be a ship instead, and Road Building pays for either.
  const route = kind === "road" || kind === "ship";
  const free = kind === snapshot?.setup?.piece || (kind === "ship" && snapshot?.setup?.piece === "road") ||
    (route && snapshot?.developmentStep?.type === "roads");
  const price = free ? (snapshot?.setup ? "" : "Free with Road Building") : costLabel((snapshot?.buildCosts ?? costs)[kind]);
  const description = `${labels[kind]}${count === undefined ? "" : `, ${count} remaining`}${price ? `. ${price}` : ""}`;
  const hideCost = () => setTooltip(undefined);
  const tapPreview = useCardTapPreview(showStock || kind === snapshot?.setup?.piece ? undefined :
    (card) => setTooltip(card ? buildCostAnchor(kind, card) : undefined), enabled);

  useEffect(() => {
    if (!tooltip) return;
    const dismiss = () => setTooltip(undefined);
    window.addEventListener("scroll", dismiss, true);
    return () => window.removeEventListener("scroll", dismiss, true);
  }, [tooltip]);

  return (
    <li className="build-item" tabIndex={enabled ? undefined : 0} {...tapPreview}
      data-card-target={animationTarget}
      aria-label={enabled ? undefined : description}
      onPointerEnter={({ currentTarget, pointerType }) => {
        if (!showStock && pointerType === "mouse") setTooltip(buildCostAnchor(kind, currentTarget));
      }}
      onPointerLeave={hideCost}
      onFocus={({ target, currentTarget }) => {
        if (!showStock && target.matches(":focus-visible")) setTooltip(buildCostAnchor(kind, currentTarget));
      }}
      onBlur={hideCost}
      onKeyDown={(event) => { if (event.key === "Escape") hideCost(); }}>
      <button type="button" className="card-face" style={{ backgroundColor: colors[kind] }}
        aria-label={description} aria-pressed={selected} disabled={!enabled} onClick={activate}>
        {kind === "settlement" || kind === "city" || kind === "castle"
          ? <BuildingIcon kind={kind} />
          : kind === "ship" ? <span className="build-symbol--ship" aria-hidden="true"><ShipIcon /></span>
          : <span className={`build-symbol--${kind}`} aria-hidden="true">{development ? "\u2726" : ""}</span>}
        {count !== undefined && <span className="card-quantity" aria-hidden="true">{count}</span>}
      </button>
      {tooltip && <BuildCost anchor={tooltip} snapshot={snapshot} />}
      {showStock && count !== undefined && <ScoreboardTooltip confirmOnSecondTap={enabled}>
        <strong>Development: {count}</strong>
      </ScoreboardTooltip>}
    </li>
  );
}

export function DevelopmentSupplyCard({ snapshot, canAct, buy, showStock = true }: {
  snapshot?: MatchSnapshot;
  canAct: boolean;
  buy: () => void;
  showStock?: boolean;
}) {
  const count = snapshot?.developmentCardsRemaining;
  return <SupplyCard kind="development" snapshot={snapshot} count={showStock ? count : undefined} showStock={showStock}
    animationTarget={showStock ? "buy-development" : undefined} activate={buy}
    enabled={canAct && snapshot?.allowedActions.buyDevelopment === true} />;
}

export function BuildSupply({ snapshot, selection, canAct, select, buy }: {
  snapshot?: MatchSnapshot;
  selection?: BuildKind;
  canAct: boolean;
  select: (kind: BuildKind) => void;
  buy: () => void;
}) {
  return (
    <aside className="build-supply card-bar" aria-label="Build supply">
      <ul className="card-row">
        {buildKinds.filter((kind) => kind === "ship" ? snapshot?.settings.expansionId === "seafarers"
          : kind !== "castle" || snapshot?.yourCheat?.id === "tijssensCastle").map((kind) => <SupplyCard key={kind} kind={kind} snapshot={snapshot}
          count={(snapshot?.supply ?? matchConfig.supply)[kind]} selected={selection === kind}
          enabled={canAct && snapshot?.allowedActions.build === true && (snapshot.options[kind]?.length ?? 0) > 0}
          activate={() => select(kind)} />)}
        <DevelopmentSupplyCard snapshot={snapshot} canAct={canAct} buy={buy} showStock={false} />
      </ul>
    </aside>
  );
}
