import { PlayerAvatar } from "../PlayerAvatar";
import { useState } from "react";
import { resourceTypes } from "../../../../shared/board";
import { canCoverResources, maxTradeOffers, type MatchPlayer, type ResourceCounts, type TradeOffer, type TradeReply, type TradeReplyTargets } from "../../../../shared/match";
import { ResourceCardStack } from "../cards/ResourceCardStack";
import { PlayerName } from "../PlayerName";
import { Countdown } from "../../match/turn/TurnControls";
import "./trading.css";

export function TradeOffers({ offers, players, viewerId, apiRoot, hand, replyTargets, serverNow, reply }: {
  offers: TradeOffer[];
  players: MatchPlayer[];
  viewerId: string;
  apiRoot: string;
  hand: ResourceCounts;
  replyTargets?: TradeReplyTargets;
  serverNow: number;
  reply: (offerId: number, response: TradeReply, partnerId?: string) => void;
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
    <aside className="trade-offers" aria-label="Trade offers">
      <h2 className="trade-offers-heading">Trade offers</h2>
      {display.entries.map((offer) => {
        const { id, fromPlayerId, give, receive, responses } = offer;
        const closing = !offers.some((current) => current.id === id);
        const outgoing = fromPlayerId === viewerId;
        const senderSeat = players.findIndex(({ id }) => id === fromPlayerId);
        const sender = <PlayerName name={players[senderSeat]?.name ?? "Player"} seat={senderSeat} />;
        const accepted = responses[viewerId] === "accepted";
        const recipients = players.flatMap((player, seat) =>
          player.id !== fromPlayerId && (!offer.toPlayerId || player.id === offer.toPlayerId)
            ? [{ player, seat, response: responses[player.id] }] : [])
          .sort((a, b) => Number(b.player.id === viewerId) - Number(a.player.id === viewerId));
        const allDeclined = recipients.length > 0 && recipients.every(({ response }) => response === "declined");
        const hasCards = canCoverResources(hand, outgoing ? give : receive);
        const targets = closing ? undefined : replyTargets?.[id];
        const canAccept = !outgoing && !accepted && targets?.replies.includes("accept");

        return (
          <section key={id} className="trade-offer" data-closing={closing || undefined}
            data-can-accept={canAccept || undefined} aria-hidden={closing || undefined}
            onAnimationEnd={closing ? (event) => {
              if (event.target !== event.currentTarget) return;
              setDisplay((current) => ({
                ...current, entries: current.entries.filter((entry) => entry.id !== id),
              }));
            } : undefined}>
            <header className="trade-offer-header">
              <h2>{outgoing ? "Your trade offer" : <>Trade from {sender}</>}</h2>
              {!closing && offer.expiresAt !== undefined && (
                <Countdown deadline={offer.expiresAt} serverNow={serverNow} label="Trade response seconds remaining" />
              )}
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
          <ResourceCardStack key={resource} resource={resource}
            count={cards[resource] ?? 0} stack={false} />
        ))}
      </ul>
    </>
  );
}
