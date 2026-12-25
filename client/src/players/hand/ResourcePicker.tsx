import { useEffect, useRef, useState, type ReactNode } from "react";
import { copiesPerResource, resourceTypes } from "../../../../shared/board";
import { cardTypes, isResource, type Card } from "../../../../shared/cards";
import {
  resourceCount, type DevelopmentAvailability, type PlayableDevelopmentCard, type PrivateHand, type CardCounts,
  type ResourceDevelopmentCard, type MatchSnapshot,
} from "../../../../shared/match";
import { selectedResource, validResourceSelection } from "../../../../shared/resourceSelection";
import { PlayerHand } from "./PlayerHand";
import { ResourceCardPicker } from "../cards/ResourceCardPicker";

export type DiscardSources = Partial<Record<Card, DOMRectReadOnly>>;
export type ResourcePick = { id: string; kind: "discard" | "gold" | "dryStreak" | "portPriority" | "portAndGold" | ResourceDevelopmentCard; required: number };
type PickerProps = {
  hand: PrivateHand;
  cheat?: MatchSnapshot["yourCheat"];
  cheatReady?: boolean;
  completedRounds?: number;
  request?: ResourcePick;
  enabled: boolean;
  confirm: (cards: CardCounts, sources: DiscardSources) => void;
  playDevelopment: (card: PlayableDevelopmentCard) => void;
  developmentAvailability: DevelopmentAvailability;
  bank?: CardCounts;
  tradeResource?: (resource: Card) => void;
  tradeGive?: CardCounts;
  children?: ReactNode;
};

const fadeDuration = 185;
const fullBank: CardCounts = Object.fromEntries(resourceTypes.map((resource) => [resource, copiesPerResource]));
const titles = {
  discard: "Discard resource cards", gold: "Choose your gold resources", dryStreak: "Choose your dry-streak resource",
  portPriority: "Choose your free port resource", portAndGold: "Choose your port and gold resources",
  harvest: "Take two resources", tradeControl: "Take all of one resource",
};

function handWithoutSelection(hand: PrivateHand, selected?: CardCounts): PrivateHand {
  if (!selected) return hand;
  const available = { ...hand.resources };
  for (const resource of cardTypes) {
    available[resource] = Math.max(0, (available[resource] ?? 0) - (selected[resource] ?? 0));
  }
  return { ...hand, resources: available };
}

export function ResourcePicker({ request, ...props }: PickerProps) {
  const [lastRequest, setLastRequest] = useState(request);
  if (request && request.id !== lastRequest?.id) setLastRequest(request);
  const shown = request ?? lastRequest;

  useEffect(() => {
    if (request || !lastRequest) return;
    const timer = setTimeout(() => setLastRequest(undefined), fadeDuration);
    return () => clearTimeout(timer);
  }, [request, lastRequest]);

  return shown
    ? <ResourcePickerSession key={shown.id} {...props} request={shown} closing={!request} />
    : <PlayerHand hand={handWithoutSelection(props.hand, props.tradeGive)}
        cheat={props.cheat} cheatReady={props.cheatReady} completedRounds={props.completedRounds}
        playDevelopment={props.playDevelopment} developmentAvailability={props.developmentAvailability}
        pickResource={props.tradeResource} resourceActionLabel="Offer">
        {props.children}
      </PlayerHand>;
}

function ResourcePickerSession({
  hand, cheat, cheatReady, completedRounds, request, enabled, confirm, playDevelopment, developmentAvailability, bank, tradeResource, tradeGive, children, closing,
}:
  Omit<PickerProps, "request"> & { request: ResourcePick; closing: boolean }) {
  const { kind, required } = request;
  const isDiscard = kind === "discard";
  const selectsResourceType = kind === "tradeControl";
  const canSelect = enabled && !closing;
  const menu = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<CardCounts>({});
  const total = resourceCount(selected);
  const visibleHand = handWithoutSelection(hand, closing ? tradeGive : isDiscard ? selected : undefined);
  // The bank only hands out resources in these choices.
  const types = isDiscard ? cardTypes : resourceTypes;
  const available = isDiscard ? hand.resources : bank ?? fullBank;
  const limitFor = (resource: Card) => isDiscard || isResource(resource) ? available[resource] ?? 0 : 0;

  function pick(resource: Card) {
    setSelected((previous) => {
      const count = previous[resource] ?? 0;
      if (selectsResourceType) return count ? {} : { [resource]: 1 };
      return resourceCount(previous) >= required || count >= limitFor(resource)
        ? previous : { ...previous, [resource]: count + 1 };
    });
  }

  function remove(resource: Card) {
    setSelected((previous) => ({ ...previous, [resource]: Math.max(0, (previous[resource] ?? 0) - 1) }));
  }

  function submit() {
    const sources: DiscardSources = {};
    if (isDiscard) {
      for (const resource of cardTypes) {
        if (!selected[resource]) continue;
        const card = menu.current?.querySelector(`[data-card-target="discard-${resource}"] .card-face`);
        if (card) sources[resource] = card.getBoundingClientRect();
      }
    }
    confirm(selected, sources);
  }

  return (
    <PlayerHand hand={visibleHand} cheat={cheat} cheatReady={cheatReady} completedRounds={completedRounds} pickResource={closing ? tradeResource : isDiscard ? pick : undefined}
      hideResourceTooltips={isDiscard}
      canPick={closing ? undefined : () => canSelect && total < required} resourceActionLabel={closing ? "Offer" : undefined}
      playDevelopment={playDevelopment} developmentAvailability={developmentAvailability}>
      <section className="discard-menu" aria-labelledby="resource-picker-title" ref={menu}
        data-closing={closing || undefined} aria-hidden={closing || undefined}>
        <h2 id="resource-picker-title">{titles[kind]}</h2>
        <p role="status">{total} of {required} selected ({required - total} left)</p>
        <ResourceCardPicker types={types} label={isDiscard ? "Cards set aside" : "Available resources"} selected={selected} pick={pick}
          actionLabel={isDiscard ? "Set aside" : undefined}
          animationTarget={isDiscard ? (resource) => `discard-${resource}` : undefined}
          canPick={(resource) => canSelect && (selectsResourceType ||
            (total < required && (selected[resource] ?? 0) < limitFor(resource)))}
          remove={selectsResourceType ? undefined : remove} removeDisabled={!canSelect} />
        <button type="button" className="end-turn-button" disabled={!canSelect ||
          !(selectsResourceType ? selectedResource(selected) !== undefined : validResourceSelection(selected, required, available))}
          onClick={submit}>
          {isDiscard ? "Confirm discard" : "Confirm"}
        </button>
      </section>
      {closing && children}
    </PlayerHand>
  );
}
