import { PlayerAvatar } from "../PlayerAvatar";
import { useLayoutEffect, useRef, useState } from "react";
import { cardTypes } from "../../../../shared/cards";
import { canCoverResources, type MatchPlayer, type CardCounts, type TradeOffer, type TradeReply, type TradeReplyTargets } from "../../../../shared/match";
import { canAcceptTrade, isTradeRecipient, isTradeResponder } from "../../../../shared/trading";
import { ResourceCardStack } from "../cards/ResourceCardStack";
import { PlayerName } from "../PlayerName";
import { Countdown } from "../../match/turn/TurnControls";
import "./trading.css";

export function TradeOffers({ offers, players, viewerId, apiRoot, hand, replyTargets, serverNow, reply }: {
  offers: TradeOffer[];
  players: MatchPlayer[];
  viewerId: string;
  apiRoot: string;
  hand: CardCounts;
  replyTargets?: TradeReplyTargets;
  serverNow: number;
  reply: (offerId: number, response: TradeReply, partnerId?: string) => void;
}) {
  // closed lists the offers this player has put away. They stay open for everyone else.
  const [display, setDisplay] = useState({ offers, entries: offers, closed: [] as number[] });
  const panel = useRef<HTMLElement>(null);
  if (display.offers !== offers) {
    const closed = display.closed.filter((closedId) => offers.some(({ id }) => id === closedId));
    const open = offers.filter(({ id }) => !closed.includes(id));
    const closing = display.entries.filter((entry) => !open.some(({ id }) => id === entry.id));
    const entries = [...open, ...closing];
    entries.sort((a, b) => a.id - b.id);
    setDisplay({ offers, entries, closed });
  }
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const updateHeight = (content: HTMLElement) => {
      content.parentElement?.style.setProperty("--trade-offer-height", `${content.offsetHeight}px`);
    };
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) updateHeight(target as HTMLElement);
    });
    for (const content of element.querySelectorAll<HTMLElement>(".trade-offer-content")) {
      updateHeight(content);
      observer.observe(content);
    }
    return () => observer.disconnect();
  }, [display.entries]);
  if (display.entries.length === 0) return null;

  return (
    <aside ref={panel} className="trade-offers" aria-label="Trade offers">
      <h2 className="trade-offers-heading">Trade offers</h2>
      {display.entries.map((offer) => {
        const { id, fromPlayerId, give, receive, responses } = offer;
        const closing = display.closed.includes(id) || !offers.some((current) => current.id === id);
        const outgoing = fromPlayerId === viewerId;
        const senderSeat = players.findIndex(({ id }) => id === fromPlayerId);
        const sender = <PlayerName name={players[senderSeat]?.name ?? "Player"} seat={senderSeat} />;
        const accepted = responses[viewerId] === "accepted";
        const recipients = players.flatMap((player, seat) =>
          isTradeRecipient(offer, player.id)
            ? [{ player, seat, response: responses[player.id] }] : [])
          .sort((a, b) => Number(b.player.id === viewerId) - Number(a.player.id === viewerId));
        const allDeclined = recipients.length > 0 && !recipients.some(({ player }) => isTradeResponder(offer, player.id));
        const hasCards = canCoverResources(hand, outgoing ? give : receive);
        const targets = closing ? undefined : replyTargets?.[id];
        const canAccept = canAcceptTrade(offer, viewerId, hand) && targets?.replies.includes("accept");
        // Closing your own offer cancels it, and closing one you have not answered declines it.
        const closeDeclines = outgoing || !responses[viewerId];

        return (
          <div key={id} className="trade-offer-slot" data-closing={closing || undefined} aria-hidden={closing || undefined}
            onAnimationEnd={closing ? (event) => {
              if (event.target !== event.currentTarget || event.animationName !== "trade-offer-exit") return;
              setDisplay((current) => ({
                ...current, entries: current.entries.filter((entry) => entry.id !== id),
              }));
            } : undefined}>
            <div className="trade-offer-content">
              <section className="trade-offer" data-can-accept={canAccept || undefined}>
                <header className="trade-offer-header">
                  <h2>{outgoing ? "Your trade offer" : <>Trade from {sender}</>}</h2>
                  <div className="trade-offer-controls">
                    <Countdown deadline={offer.expiresAt} serverNow={serverNow} label="Trade response seconds remaining" />
                    <button type="button" className="end-turn-button trade-close"
                      aria-label={outgoing ? "Close and cancel this offer" : closeDeclines ? "Close and decline this offer" : "Close this offer"}
                      disabled={closeDeclines && !targets?.replies.includes("decline")}
                      onClick={() => {
                        if (closeDeclines) reply(id, "decline");
                        if (!outgoing) setDisplay((current) => ({ ...current, closed: [...current.closed, id] }));
                      }}>×</button>
                  </div>
                </header>
                <div className="trade-terms">
                  <TradeTerms label="You give" cards={outgoing ? give : receive} />
                  <TradeTerms label="You get" cards={outgoing ? receive : give} />
                </div>
                {recipients.length > 0 && (
                  <ul className="trade-responses" aria-label="Player responses">
                    {recipients.map(({ player, seat, response }) => (
                      <li key={player.id}>
                        <PlayerAvatar player={player} apiRoot={apiRoot} seat={seat} className="trade-partner-icon" />
                        <PlayerName name={player.name} seat={seat} />
                        {player.id === viewerId && !response ? (
                          <div className="trade-response-actions">
                            <button type="button" className="end-turn-button trade-response-choice trade-decline"
                              disabled={!targets?.replies.includes("decline")} onClick={() => reply(id, "decline")}>Decline</button>
                            <button type="button" className="end-turn-button trade-response-choice trade-accept"
                              disabled={!canAccept} onClick={() => reply(id, "accept")}>Accept</button>
                          </div>
                        ) : outgoing && response === "accepted" ? (
                          <div className="trade-response-actions">
                            <span className="trade-response-status" data-response="accepted">Accepted</span>
                            <button type="button" className="end-turn-button trade-response-choice trade-confirm"
                              aria-label={`Trade with ${player.name}`}
                              disabled={!targets?.confirmPlayerIds.includes(player.id)}
                              onClick={() => reply(id, "confirm", player.id)}>Trade</button>
                          </div>
                        ) : (
                          <span className="trade-response-status" data-response={response}>
                            {response === "accepted" ? "Accepted" : response === "declined" ? "Declined" : "Pending"}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {!outgoing && accepted && <p className="trade-waiting">Waiting for {sender} to choose a player.</p>}
                {!closing && !hasCards && <p>You do not have the cards to make this trade.</p>}
                {(outgoing || accepted) && (
                  <div className="trade-actions">
                    <button type="button" className="end-turn-button" disabled={!targets?.replies.includes("decline")}
                      onClick={() => reply(id, "decline")}>{outgoing ? allDeclined ? "Dismiss" : "Cancel" : "Withdraw"}</button>
                  </div>
                )}
              </section>
            </div>
          </div>
        );
      })}
    </aside>
  );
}

function TradeTerms({ label, cards }: { label: string; cards: CardCounts }) {
  return (
    <>
      <span>{label}</span>
      <ul className="card-row" aria-label={label}>
        {cardTypes.filter((resource) => (cards[resource] ?? 0) > 0).map((resource) => (
          <ResourceCardStack key={resource} resource={resource}
            count={cards[resource] ?? 0} />
        ))}
      </ul>
    </>
  );
}
