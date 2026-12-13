import { useEffect, useRef, useState, type ReactNode } from "react";
import { copiesPerResource, resources, resourceTypes, type Resource } from "../../../../shared/board";
import {
  resourceCount, type DevelopmentAvailability, type PlayableDevelopmentCard, type PrivateHand, type ResourceCounts,
  type ResourceDevelopmentCard,
} from "../../../../shared/match";
import { selectedResource, validResourceSelection } from "../../../../shared/resourceSelection";
import { ResourceCardStack } from "../cards/ResourceCardStack";
import { PlayerHand } from "./PlayerHand";
import { ResourceCardPicker } from "../cards/ResourceCardPicker";

export type DiscardSources = Partial<Record<Resource, DOMRectReadOnly>>;
export type ResourcePick = { id: string; kind: "discard" | "gold" | "dryStreak" | "portPriority" | "portAndGold" | ResourceDevelopmentCard; required: number };
type PickerProps = {
  hand: PrivateHand;
  request?: ResourcePick;
  enabled: boolean;
  confirm: (cards: ResourceCounts, sources: DiscardSources) => void;
  playDevelopment: (card: PlayableDevelopmentCard) => void;
  developmentAvailability: DevelopmentAvailability;
  bank?: ResourceCounts;
  tradeResource?: (resource: Resource) => void;
  tradeGive?: ResourceCounts;
  children?: ReactNode;
};

const fadeDuration = 185;
const fullBank: ResourceCounts = Object.fromEntries(resourceTypes.map((resource) => [resource, copiesPerResource]));
const titles = {
  discard: "Discard resource cards", gold: "Choose your gold resources", dryStreak: "Choose your dry-streak resource",
  portPriority: "Choose your free port resource", portAndGold: "Choose your port and gold resources",
  harvest: "Take two resources", tradeControl: "Take all of one resource",
};

function handWithoutSelection(hand: PrivateHand, selected?: ResourceCounts): PrivateHand {
  if (!selected) return hand;
  const available = { ...hand.resources };
  for (const resource of resourceTypes) {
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
        playDevelopment={props.playDevelopment} developmentAvailability={props.developmentAvailability}
        pickResource={props.tradeResource} resourceActionLabel="Offer">
        {props.children}
      </PlayerHand>;
}

function ResourcePickerSession({
  hand, request, enabled, confirm, playDevelopment, developmentAvailability, bank, tradeResource, tradeGive, children, closing,
}:
  Omit<PickerProps, "request"> & { request: ResourcePick; closing: boolean }) {
  const { kind, required } = request;
  const isDiscard = kind === "discard";
  const selectsResourceType = kind === "tradeControl";
  const canSelect = enabled && !closing;
  const menu = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState<ResourceCounts>({});
  const total = resourceCount(selected);
  const visibleHand = handWithoutSelection(hand, closing ? tradeGive : isDiscard ? selected : undefined);
  const available = isDiscard ? hand.resources : bank ?? fullBank;
  const limitFor = (resource: Resource) => available[resource] ?? 0;

  function pick(resource: Resource) {
    setSelected((previous) => {
      const count = previous[resource] ?? 0;
      if (selectsResourceType) return count ? {} : { [resource]: 1 };
      return resourceCount(previous) >= required || count >= limitFor(resource)
        ? previous : { ...previous, [resource]: count + 1 };
    });
  }

  function remove(resource: Resource) {
    setSelected((previous) => ({ ...previous, [resource]: Math.max(0, (previous[resource] ?? 0) - 1) }));
  }

  function submit() {
    const sources: DiscardSources = {};
    if (isDiscard) {
      for (const resource of resourceTypes) {
        if (!selected[resource]) continue;
        const card = menu.current?.querySelector(`[data-card-target="discard-${resource}"] .card-face`);
        if (card) sources[resource] = card.getBoundingClientRect();
      }
    }
    confirm(selected, sources);
  }

  return (
    <PlayerHand hand={visibleHand} pickResource={closing ? tradeResource : isDiscard ? pick : undefined}
      canPick={closing ? undefined : () => canSelect && total < required} resourceActionLabel={closing ? "Offer" : undefined}
      playDevelopment={playDevelopment} developmentAvailability={developmentAvailability}>
      <section className="discard-menu" aria-labelledby="resource-picker-title" ref={menu}
        data-closing={closing || undefined} aria-hidden={closing || undefined}>
        <h2 id="resource-picker-title">{titles[kind]}</h2>
        <p role="status">{total} of {required} selected ({required - total} left)</p>
        {!isDiscard && <ResourceCardPicker label="Available resources" selected={selected} pick={pick}
          canPick={(resource) => canSelect && (selectsResourceType ||
            (total < required && (selected[resource] ?? 0) < limitFor(resource)))}
          remove={selectsResourceType ? undefined : remove} removeDisabled={!canSelect} />}
        {isDiscard && (
          <ul className="card-row discard-selection" aria-label="Cards set aside">
            {resourceTypes.map((resource) => {
              const { label } = resources[resource];
              const count = selected[resource] ?? 0;
              return (
                <ResourceCardStack key={resource} resource={resource} count={count}
                  animationTarget={`discard-${resource}`}
                  action={{
                    label: `Return ${label} to hand`,
                    run: () => remove(resource), disabled: !canSelect || count === 0,
                  }} />
              );
            })}
          </ul>
        )}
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
