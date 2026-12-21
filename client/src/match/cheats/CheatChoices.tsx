import { resourceText } from "../../players/cards/resourceText";
import { useState, type CSSProperties } from "react";
import { Countdown } from "../turn/TurnControls";
import { cheatException, cheats, type CheatOffer } from "../../../../shared/cheats";
import { developmentCards, type MatchAction, type MatchSnapshot } from "../../../../shared/match";
import { developmentCardColor } from "../../players/cards/CardStack";
import { DevelopmentCardIcon } from "../../players/cards/DevelopmentCardIcon";
import { CheatIcon } from "./CheatIcon";
import "./cheats.css";

function offerValue(offer: CheatOffer) {
  if (offer.round !== undefined) return `After round ${offer.round}`;
  if (offer.discardLimit !== undefined) return `Discard limit ${offer.discardLimit}`;
}

type ChoiceProps = {
  snapshot: MatchSnapshot;
  connected: boolean;
  act: (action: MatchAction) => boolean;
};

function CheatDraft({ draft, selected, serverNow, connected, act }: {
  draft: MatchSnapshot["cheatDraft"];
  selected: MatchSnapshot["yourCheat"];
  serverNow: number;
} & Pick<ChoiceProps, "connected" | "act">) {
  const [showingMap, setShowingMap] = useState(false);
  // Keep the last offers mounted briefly through the exit transition.
  const [lastDraft, setLastDraft] = useState(draft);
  if (draft && draft !== lastDraft) setLastDraft(draft);
  const displayDraft = draft ?? lastDraft;
  const open = !!draft && !selected;
  if (!displayDraft) return null;
  return (
    <section className="cheat-choice-overlay cheat-draft-overlay" data-open={open || undefined}
      data-show-map={showingMap || undefined} aria-hidden={!open}
      ref={element => { if (element) element.inert = !open; }}>
      <div className="cheat-choice-panel cheat-draft-panel" aria-label="Choose a cheat" aria-hidden={showingMap}
        ref={element => { if (element) element.inert = showingMap; }}>
        <div className="cheat-draft-content">
          <h2>Choose a cheat</h2>
          <div className="cheat-draft-cards">
            {displayDraft.offers.map(offer => {
              const value = offerValue(offer);
              const exception = cheatException(offer.id);
              return (
                <button type="button" className="cheat-draft-card" data-cheat-offer={offer.id} key={offer.id} aria-pressed={selected?.id === offer.id}
                  disabled={!connected || !open} onClick={() => act({ type: "chooseCheat", cheat: offer.id })}>
                  <CheatIcon id={offer.id} />
                  <strong>{cheats[offer.id].name}</strong>
                  {value && <b>{value}</b>}
                  <span>{resourceText(cheats[offer.id].detail)}</span>
                  {exception && <span className="cheat-rule-exception">{exception}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <p className="cheat-draft-note">A random cheat is assigned when time runs out.</p>
      </div>
      <div className="cheat-draft-footer">
        <button type="button" className="cheat-map-toggle" onClick={() => setShowingMap(current => !current)}>
          {showingMap ? "Show cheat picker" : "Show map"}
        </button>
        {displayDraft.deadline !== undefined && (
          <div className="cheat-draft-clock">
            {open && <Countdown deadline={displayDraft.deadline} serverNow={serverNow} label="Time left to choose a cheat" />}
          </div>
        )}
      </div>
    </section>
  );
}

function DevelopmentPicker({ snapshot, connected, act }: ChoiceProps) {
  const options = snapshot.developmentPurchaseOptions;
  const [lastOptions, setLastOptions] = useState(options);
  if (options && options !== lastOptions) setLastOptions(options);
  const cards = options ?? lastOptions;
  if (!cards) return null;
  return (
    <section className="cheat-choice-overlay cheat-draft-overlay development-choice-overlay" data-open={!!options || undefined}
      aria-hidden={!options} ref={element => { if (element) element.inert = !options; }}>
      <div className="cheat-choice-panel" aria-label="Choose a development card">
        <h2>Choose your development card</h2>
        <div className="cheat-choice-grid">
          {cards.map(card => (
            <button type="button" className="cheat-choice-card" key={card}
              disabled={!connected || !options} onClick={() => act({ type: "chooseDevelopmentPurchase", card })}>
              <span className="card-face development-choice-face"
                style={{ "--card-color": developmentCardColor } as CSSProperties}>
                <DevelopmentCardIcon card={card} />
              </span>
              <strong>{developmentCards[card]}</strong>
            </button>
          ))}
        </div>
        <div className="development-choice-clock">
          {options && snapshot.deadline !== null && <Countdown deadline={snapshot.deadline} serverNow={snapshot.serverNow}
            label="Time left in the turn" />}
        </div>
        <p>If time runs out, you receive the first card and your turn ends.</p>
      </div>
    </section>
  );
}

export function CheatChoices({ snapshot, connected, act }: ChoiceProps) {
  return <>
    <CheatDraft key={snapshot.gameStartRevision} draft={snapshot.cheatDraft} selected={snapshot.yourCheat}
      serverNow={snapshot.serverNow} connected={connected} act={act} />
    <DevelopmentPicker key={`development-${snapshot.gameStartRevision}`} snapshot={snapshot} connected={connected} act={act} />
  </>;
}
