import { useState } from "react";
import { resources, resourceTypes } from "../../../shared/board";
import { canCoverResources, maxTradeOffers, type MatchPlayer, type ResourceCounts, type TradeOffer, type TradeReply } from "../../../shared/match";
import { terrainIconUrls } from "../board/tileArtwork";
import { CardStack } from "./CardStack";
import { Countdown } from "../match/TurnControls";
import "./trading.css";

export function TradeOffers({ offers, players, viewerId, activePlayerId, hand, enabled, canDecline, serverNow, reply }: {
  offers: TradeOffer[];
  players: MatchPlayer[];
  viewerId: string;
  activePlayerId: string | null;
  hand: ResourceCounts;
  enabled: boolean;
  canDecline: boolean;
  serverNow: number;
  reply: (offerId: number, response: TradeReply) => void;
}) {
  const [display, setDisplay] = useState({ offers, entries: offers });
  if (display.offers !== offers) {
    const closing = display.entries.filter((entry) => !offers.some(({ id }) => id === entry.id));
    const entries = [...offers, ...closing.slice(0, maxTradeOffers - offers.length)];
    entries.sort((a, b) => a.id - b.id);
    setDisplay({ offers, entries });
  }
  if (display.entries.length === 0) return null;

  return (
    <aside className="trade-offers" aria-label="Player trades">
      {display.entries.map((offer) => {
        const { id, fromPlayerId, toPlayerId, give, receive, status } = offer;
        const closing = !offers.some((current) => current.id === id);
        const outgoing = fromPlayerId === viewerId;
        const other = players.find(({ id }) => id === (outgoing ? toPlayerId : fromPlayerId))?.name ?? "Player";
        const accepted = status === "accepted";
        const hasCards = canCoverResources(hand, outgoing ? give : receive);
        const canReply = enabled && fromPlayerId === activePlayerId && !closing && hasCards;

        return (
          <section key={id} className="trade-offer" data-closing={closing || undefined} aria-hidden={closing || undefined}
            onAnimationEnd={closing ? () => setDisplay((current) => ({
              ...current, entries: current.entries.filter((entry) => entry.id !== id),
            })) : undefined}>
            <h2>{outgoing ? `Trade with ${other}` : `Trade from ${other}`}</h2>
            <div className="trade-terms">
              <TradeTerms label="You give" cards={outgoing ? give : receive} />
              <TradeTerms label="You get" cards={outgoing ? receive : give} />
            </div>
            {outgoing && !accepted && <p>Waiting for {other} to accept</p>}
            {outgoing && accepted && <p>{other} accepted</p>}
            {!outgoing && accepted && <p>Waiting for {other} to confirm</p>}
            {!closing && outgoing === accepted && !hasCards && <p>You don’t have the cards to make this trade.</p>}
            <div className="trade-actions">
              {!closing && offer.expiresAt !== undefined && (
                <Countdown deadline={offer.expiresAt} serverNow={serverNow} label="Trade response seconds remaining" />
              )}
              <button type="button" className="end-turn-button" disabled={!canDecline || closing}
                onClick={() => reply(id, "decline")}>{outgoing ? "Cancel" : "Decline"}</button>
              {outgoing === accepted && (
                <button type="button" className="end-turn-button" disabled={!canReply}
                  onClick={() => reply(id, outgoing ? "confirm" : "accept")}>{outgoing ? "Confirm" : "Accept"}</button>
              )}
            </div>
          </section>
        );
      })}
    </aside>
  );
}

function TradeTerms({ label, cards }: { label: string; cards: ResourceCounts }) {
  return (
    <>
      <span>{label}</span>
      <ul className="card-row" aria-label={label}>
        {resourceTypes.filter((resource) => (cards[resource] ?? 0) > 0).map((resource) => (
          <CardStack key={resource} label={resources[resource].label} color={resources[resource].color}
            count={cards[resource] ?? 0} stack={false}>
            <img src={terrainIconUrls[resource]} alt="" />
          </CardStack>
        ))}
      </ul>
    </>
  );
}
