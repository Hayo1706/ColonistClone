import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { resources, resourceTypes, type Resource } from "../../../../shared/board";
import { ResourceCardStack } from "../cards/ResourceCardStack";
import { CardStack, developmentCardColor } from "../cards/CardStack";
import { cardStackDepth } from "../cards/cardStackDepth";
import { DevelopmentCardIcon } from "../cards/DevelopmentCardIcon";
import {
  developmentCards, type DevelopmentAvailability, type DevelopmentCard, type DevelopmentStatus,
  type PlayableDevelopmentCard, type PrivateHand,
} from "../../../../shared/match";
import "../players-overlay.css";

const developmentTypes = Object.keys(developmentCards) as DevelopmentCard[];
const effects = {
  guard: "Move the robber and steal a resource without a discard round.",
  roadCrew: "Place up to two connected roads for free.",
  harvest: "Take two resource cards from the bank.",
  tradeControl: "Take all cards of one resource from the other players.",
  bonusPoint: "Adds one point to your score automatically.",
};
const locked: Record<Exclude<DevelopmentStatus, "ready" | "turn" | "noTarget">, string> = {
  new: "Bought this turn. Play it on your next turn.",
  used: "You already activated a development card this turn.",
  waiting: "Play it when the current step is complete.",
  bank: "The bank has fewer than two resource cards.",
};

export function PlayerHand({ hand, pickResource, canPick, resourceActionLabel = "Set aside", playDevelopment, developmentAvailability, children, dryStreak }: {
  hand: PrivateHand;
  pickResource?: (resource: Resource) => void;
  canPick?: (resource: Resource) => boolean;
  resourceActionLabel?: string;
  playDevelopment?: (card: PlayableDevelopmentCard) => void;
  developmentAvailability?: DevelopmentAvailability;
  children?: ReactNode;
  dryStreak?: { count: number; limit: number };
}) {
  const [inspection, setInspection] = useState<{ card: DevelopmentCard; x: number; y: number }>();
  const panel = useRef<HTMLElement>(null);
  const ownedDevelopment = developmentTypes.filter((card) => (hand.development[card] ?? 0) > 0);
  const stackDepths = [
    ...resourceTypes.map((resource) => cardStackDepth(hand.resources[resource] ?? 0)),
    ...ownedDevelopment.map((card) => cardStackDepth(hand.development[card] ?? 0)),
  ];
  const handSize = {
    "--hand-card-count": stackDepths.length,
    "--hand-stack-space": `calc(${stackDepths.map((depth) => `min(${depth}px, var(--hand-stack-depth))`).join(" + ")})`,
  } as CSSProperties;

  useLayoutEffect(() => {
    const element = panel.current;
    const footer = element?.parentElement;
    const supply = footer?.querySelector(".build-supply");
    if (!element || !footer?.classList.contains("match-footer") || !supply) return;

    function align() {
      if (!element || !footer || !supply) return;
      const gap = Number.parseFloat(getComputedStyle(footer).columnGap);
      const centeredWidth = element.getBoundingClientRect().width + 2 * (supply.getBoundingClientRect().width + gap);
      footer.toggleAttribute("data-edge-aligned", centeredWidth > footer.getBoundingClientRect().width + 0.5);
    }

    const resize = new ResizeObserver(align);
    resize.observe(footer);
    resize.observe(element);
    resize.observe(supply);
    align();
    return () => {
      resize.disconnect();
      footer.removeAttribute("data-edge-aligned");
    };
  }, []);

  function lockMessage(card: DevelopmentCard) {
    const status = card === "bonusPoint" ? "ready" : developmentAvailability?.[card] ?? "waiting";
    if (status === "noTarget") return card === "roadCrew" ? "There is no legal road placement." : "There is no legal tile for the robber.";
    return status === "ready" || status === "turn" ? undefined : locked[status];
  }

  return (
    <aside ref={panel} className="player-hand card-bar" aria-label="Your hand" style={handSize}>
      {dryStreak !== undefined && (
        <span className="dry-streak-counter" title="Production rolls without receiving a resource">
          Dry streak <strong>{dryStreak.count}/{dryStreak.limit}</strong>
        </span>
      )}
      <ul className="card-row" aria-label="Your cards" onScroll={() => setInspection(undefined)}>
        {resourceTypes.map((resource) => {
          const { label } = resources[resource];
          const count = hand.resources[resource] ?? 0;
          return (
            <ResourceCardStack key={resource} resource={resource} count={count}
              action={pickResource ? {
                label: `${resourceActionLabel} ${label}`, run: () => pickResource(resource),
                disabled: count === 0 || canPick?.(resource) === false,
              } : undefined}
              animationTarget={`hand-${resource}`} iconAlt={label} />
          );
        })}
        {ownedDevelopment.map((card) => (
          <CardStack
            key={card}
            label={developmentCards[card]}
            color={developmentCardColor}
            count={hand.development[card] ?? 0}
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
      {inspection && ownedDevelopment.includes(inspection.card) && (
        <div className="development-tooltip" role="tooltip"
          style={{ left: `clamp(min(9.5rem, 50vw), ${inspection.x}px, max(50vw, calc(100vw - 9.5rem)))`, top: inspection.y }}>
          <strong>{developmentCards[inspection.card]}</strong>
          <p>{effects[inspection.card]}</p>
          {lockMessage(inspection.card) && <p>{lockMessage(inspection.card)}</p>}
        </div>
      )}
      {children}
    </aside>
  );
}
