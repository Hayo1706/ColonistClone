import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { resources, resourceTypes, type Resource } from "../../../../shared/board";
import { CheatHandCard } from "../../match/cheats/CheatHandCard";
import { ResourceCardStack } from "../cards/ResourceCardStack";
import { CardStack, developmentCardColor } from "../cards/CardStack";
import { DevelopmentCardIcon } from "../cards/DevelopmentCardIcon";
import {
  developmentCards, type DevelopmentAvailability, type DevelopmentCard, type DevelopmentStatus,
  type PlayableDevelopmentCard, type PrivateHand, type MatchSnapshot,
} from "../../../../shared/match";
import "../players-overlay.css";

const developmentTypes = Object.keys(developmentCards) as DevelopmentCard[];
const effects = {
  guard: "Move the robber and steal 1 resource. No discards.",
  roadCrew: "Place up to 2 free connected roads.",
  harvest: "Take 2 resources from the bank.",
  tradeControl: "Take all of one resource from your opponents.",
  bonusPoint: "+1 victory point automatically.",
};
const locked: Record<Exclude<DevelopmentStatus, "ready" | "turn" | "noTarget">, string> = {
  new: "Bought this turn. Play next turn.",
  used: "Already played a development card this turn.",
  waiting: "Finish the current step first.",
  bank: "Bank has fewer than 2 resources.",
};

export function PlayerHand({ hand, cheat, cheatReady = false, completedRounds = 0, pickResource, canPick, resourceActionLabel = "Set aside", hideResourceTooltips, playDevelopment, developmentAvailability, children }: {
  hand: PrivateHand;
  cheat?: MatchSnapshot["yourCheat"];
  cheatReady?: boolean;
  completedRounds?: number;
  pickResource?: (resource: Resource) => void;
  canPick?: (resource: Resource) => boolean;
  resourceActionLabel?: string;
  hideResourceTooltips?: boolean;
  playDevelopment?: (card: PlayableDevelopmentCard) => void;
  developmentAvailability?: DevelopmentAvailability;
  children?: ReactNode;
}) {
  const [inspection, setInspection] = useState<{ card: DevelopmentCard; x: number; y: number }>();
  const ownedDevelopment = developmentTypes.filter((card) => (hand.development[card] ?? 0) > 0);
  const hasCheat = !!cheat;
  const cardRow = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    const row = cardRow.current;
    if (!row) return;
    const centerCards = () => {
      row.scrollLeft = (row.scrollWidth - row.clientWidth) / 2;
    };
    centerCards();
    const observer = new ResizeObserver(centerCards);
    observer.observe(row);
    return () => observer.disconnect();
  }, [ownedDevelopment.length, hasCheat]);

  // A vertical mouse wheel over the hand scrolls the cards sideways when they overflow.
  useEffect(() => {
    const row = cardRow.current;
    if (!row) return;
    const scrollSideways = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (row.scrollWidth <= row.clientWidth) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : 1;
      event.preventDefault();
      row.scrollLeft += event.deltaY * unit;
    };
    row.addEventListener("wheel", scrollSideways, { passive: false });
    return () => row.removeEventListener("wheel", scrollSideways);
  }, []);

  function lockMessage(card: DevelopmentCard) {
    const status = card === "bonusPoint" ? "ready" : developmentAvailability?.[card] ?? "waiting";
    if (status === "noTarget") return card === "roadCrew" ? "There is no legal road placement." : "There is no legal tile for the robber.";
    return status === "ready" || status === "turn" ? undefined : locked[status];
  }

  return (
    <aside className="player-hand card-bar" aria-label="Your hand">
      <span className="hand-turn-highlight" aria-hidden="true" />
      <ul ref={cardRow} className="card-row" aria-label="Your cards" onScroll={() => setInspection(undefined)}>
        {cheat && <>
          <CheatHandCard offer={cheat} completedRounds={completedRounds} cheatReady={cheatReady} />
          <li className="hand-card-divider" aria-hidden="true" />
        </>}
        {resourceTypes.map((resource) => {
          const { label } = resources[resource];
          const count = hand.resources[resource] ?? 0;
          return (
            <ResourceCardStack key={resource} resource={resource} count={count} scoreboardTooltip={!hideResourceTooltips}
              action={pickResource ? {
                label: `${resourceActionLabel} ${label}`, run: () => pickResource(resource),
                disabled: count === 0 || canPick?.(resource) === false,
              } : undefined}
              animationTarget={`hand-${resource}`} iconAlt={label} />
          );
        })}
        {ownedDevelopment.length > 0 && <li className="hand-card-divider" aria-hidden="true" />}
        {ownedDevelopment.map((card) => (
          <CardStack
            key={card}
            label={developmentCards[card]}
            color={developmentCardColor}
            count={hand.development[card] ?? 0}
            dimFace={card !== "bonusPoint" && developmentAvailability?.[card] !== "ready"}
            animationTarget={`hand-development-${card}`}
            details={[effects[card], lockMessage(card)].filter(Boolean).join(" ")}
            inspect={(element) => {
              const rect = element?.getBoundingClientRect();
              setInspection(rect ? { card, x: rect.left + rect.width / 2, y: rect.top } : undefined);
            }}
            action={playDevelopment && card !== "bonusPoint" ? {
              label: `Play ${developmentCards[card]}`, run: () => playDevelopment(card),
              disabled: developmentAvailability?.[card] !== "ready",
            } : undefined}
          >
            <DevelopmentCardIcon card={card} />
          </CardStack>
        ))}
      </ul>
      {inspection && ownedDevelopment.includes(inspection.card) && createPortal(
        <div className="info-tooltip card-info-tooltip development-tooltip" role="tooltip"
          style={{ left: `clamp(min(9.5rem, 50vw), ${inspection.x}px, max(50vw, calc(100vw - 9.5rem)))`, top: inspection.y }}>
          <strong>{developmentCards[inspection.card]}</strong>
          <p>{effects[inspection.card]}</p>
          {lockMessage(inspection.card) && <p>{lockMessage(inspection.card)}</p>}
        </div>, document.body
      )}
      {children}
    </aside>
  );
}
