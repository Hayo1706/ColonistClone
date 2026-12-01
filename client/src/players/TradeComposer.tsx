import { useEffect, useRef, useState } from "react";
import { copiesPerResource, resources, resourceTypes, type Resource } from "../../../shared/board";
import {
  bankTradeReceiveLimits, bankTradeSize, canCoverResources, resourceCount,
  type MatchPlayer, type ResourceCounts, type TradeAction,
} from "../../../shared/match";
import { ResourceCardPicker } from "./ResourceCardPicker";
import "./trading.css";

export function TradeComposer({
  give, hand, bank, rates, opponents, enabled, removeGive, submit, close,
}: {
  give: ResourceCounts;
  hand: ResourceCounts;
  bank: ResourceCounts;
  rates: Record<Resource, number>;
  opponents: MatchPlayer[];
  enabled: boolean;
  removeGive: (resource: Resource) => void;
  submit: (action: TradeAction) => boolean;
  close: () => void;
}) {
  const [selectedPlayer, setSelectedPlayer] = useState("");
  const [receive, setReceive] = useState<ResourceCounts>({});
  const menu = useRef<HTMLElement>(null);
  const toPlayerId = selectedPlayer || opponents[0]?.id;
  const canGive = enabled && resourceCount(give) > 0 && canCoverResources(hand, give);
  const receiveCount = resourceCount(receive);
  const bankSize = bankTradeSize(give, rates);
  const bankLimits = bankTradeReceiveLimits(give, bank, rates);
  const discounts = resourceTypes.filter((resource) => rates[resource] === 2).map((resource) => resources[resource].label);
  const baseRate = resourceTypes.some((resource) => rates[resource] === 3) ? 3 : 4;
  const bankRatesLabel = discounts.length === 0 ? `${baseRate}:1`
    : discounts.length === resourceTypes.length ? "2:1 for all resources"
    : `2:1 ${discounts.join(", ")} · ${baseRate}:1 for other resources`;
  const bankTrade: TradeAction | undefined =
    canGive && receiveCount > 0 && receiveCount === bankSize && canCoverResources(bankLimits, receive)
      ? { type: "bankTrade", give, receive } : undefined;
  const playerTrade: TradeAction | undefined =
    canGive && receiveCount > 0 && toPlayerId && opponents.some(({ id }) => id === toPlayerId)
      ? { type: "offerTrade", toPlayerId, give, receive } : undefined;

  useEffect(() => {
    function dismissOutside(event: MouseEvent) {
      const { target } = event;
      if (!(target instanceof Element) || menu.current?.contains(target)) return;
      const handCard = target.closest<HTMLElement>(".player-hand [data-card-target]");
      if (resourceTypes.some((resource) => handCard?.dataset.cardTarget === `hand-${resource}`)) return;
      close();
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }

    document.addEventListener("click", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("click", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [close]);

  function changeReceive(resource: Resource, amount: number) {
    setReceive((current) => ({ ...current, [resource]: Math.max(0, (current[resource] ?? 0) + amount) }));
  }

  function startTrade(action?: TradeAction) {
    if (action && submit(action)) close();
  }

  return (
    <section ref={menu} className="discard-menu trade-composer" aria-labelledby="trade-title">
      <h2 id="trade-title">Trade resources</h2>
      <p>You give</p>
      <ResourceCardPicker label="You give" selected={give} actionLabel="Remove"
        canPick={(resource) => (give[resource] ?? 0) > 0} pick={removeGive} />
      {opponents.length > 1 && <label className="trade-recipient">
        Player
        <select value={toPlayerId} onChange={(event) => setSelectedPlayer(event.currentTarget.value)}>
          {opponents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>}
      <p>You get</p>
      <ResourceCardPicker label="You get" selected={receive}
        canPick={(resource) => enabled && (receive[resource] ?? 0) < copiesPerResource}
        pick={(resource) => changeReceive(resource, 1)} remove={(resource) => changeReceive(resource, -1)} />
      <div className="trade-actions">
        <button type="button" className="end-turn-button" disabled={!playerTrade}
          onClick={() => startTrade(playerTrade)}>Trade with players</button>
        <button type="button" className="end-turn-button" disabled={!bankTrade}
          onClick={() => startTrade(bankTrade)}>Trade with bank</button>
      </div>
      <small>Bank rates · {bankRatesLabel}</small>
    </section>
  );
}
