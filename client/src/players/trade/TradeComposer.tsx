import { useEffect, useRef, useState } from "react";
import { copiesPerResource } from "../../../../shared/board";
import { cardTypes, type Card } from "../../../../shared/cards";
import {
  type BankTradeRates, type CardCounts, type TradeAction,
} from "../../../../shared/match";
import { canOfferTrade, canTradeWithBank as canExchangeWithBank } from "../../../../shared/trading";
import { ResourceCardPicker } from "../cards/ResourceCardPicker";
import { InlineResourceCard } from "../cards/InlineResourceCard";
import "./trading.css";

export function TradeComposer({
  give, hand, bank, rates, limits, canOffer, canTradeWithBank, changeGive, submit, close,
}: {
  give: CardCounts;
  hand: CardCounts;
  bank: CardCounts;
  rates: BankTradeRates;
  // The most of each resource any one other player holds.
  limits?: CardCounts;
  canOffer: boolean;
  canTradeWithBank: boolean;
  changeGive: (resource: Card, amount: number) => void;
  submit: (action: TradeAction) => boolean;
  close: () => void;
}) {
  const [receive, setReceive] = useState<CardCounts>({});
  const menu = useRef<HTMLElement>(null);
  const rateGroups = new Map<string, Card[]>();
  for (const resource of cardTypes) {
    for (const rate of rates[resource]) {
      const label = `${rate.give}:${rate.receive}`;
      const group = rateGroups.get(label) ?? [];
      group.push(resource);
      rateGroups.set(label, group);
    }
  }
  const bankTrade: TradeAction | undefined =
    canTradeWithBank && canExchangeWithBank(hand, give, receive, bank, rates)
      ? { type: "bankTrade", give, receive } : undefined;
  // Nobody could take an offer that asks for more of a resource than any one player holds.
  const unavailable = canOffer && !!limits && cardTypes.some((resource) => (receive[resource] ?? 0) > (limits[resource] ?? 0));
  const playerTrade: TradeAction | undefined =
    canOffer && !unavailable && canOfferTrade(hand, give, receive)
      ? { type: "offerTrade", give, receive } : undefined;

  useEffect(() => {
    function dismissOutside(event: MouseEvent) {
      const { target } = event;
      if (!(target instanceof Element) || menu.current?.contains(target)) return;
      const handCard = target.closest<HTMLElement>(".player-hand [data-card-target]");
      if (cardTypes.some((resource) => handCard?.dataset.cardTarget === `hand-${resource}`)) return;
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

  function changeReceive(resource: Card, amount: number) {
    setReceive((current) => ({ ...current, [resource]: Math.max(0, (current[resource] ?? 0) + amount) }));
  }

  function startTrade(action?: TradeAction) {
    if (action && submit(action)) close();
  }

  return (
    <section ref={menu} className="discard-menu trade-composer" aria-labelledby="trade-title">
      <header className="trade-composer-header">
        <h2 id="trade-title">Trade resources</h2>
        <button type="button" className="end-turn-button trade-close" aria-label="Close trade menu" onClick={close}>×</button>
      </header>
      <p>You give</p>
      <ResourceCardPicker label="You give" selected={give}
        canPick={(resource) => (canOffer || canTradeWithBank) && (give[resource] ?? 0) < (hand[resource] ?? 0)}
        pick={(resource) => changeGive(resource, 1)} remove={(resource) => changeGive(resource, -1)} />
      <p>You get</p>
      <ResourceCardPicker label="You get" selected={receive}
        canPick={(resource) => (canOffer || canTradeWithBank) && (receive[resource] ?? 0) < copiesPerResource}
        pick={(resource) => changeReceive(resource, 1)} remove={(resource) => changeReceive(resource, -1)} />
      <div className="trade-actions">
        <button type="button" className="end-turn-button" onClick={close}>Cancel</button>
        <button type="button" className={`end-turn-button${unavailable ? " trade-unavailable" : ""}`} disabled={!playerTrade}
          onClick={() => startTrade(playerTrade)}>Trade with players</button>
        <button type="button" className="end-turn-button" disabled={!bankTrade}
          onClick={() => startTrade(bankTrade)}>Trade with bank</button>
      </div>
      {unavailable && <p className="trade-error" role="alert">Nobody has all the cards you asked for.</p>}
      <dl className="trade-rates" aria-label="Bank rates">
        {Array.from(rateGroups, ([rate, group]) => (
          <div key={rate}>
            <dt>{rate}</dt>
            <dd>{group.length === cardTypes.length ? "Any resource" : group.map((resource, index) => (
              <span key={resource}>{index > 0 && " "}<InlineResourceCard resource={resource} /></span>
            ))}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
