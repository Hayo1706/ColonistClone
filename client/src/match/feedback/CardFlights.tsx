import { useEffect, useLayoutEffect, useRef, type MutableRefObject } from "react";
import { flushSync } from "react-dom";
import { resources, resourceTypes, type Resource } from "../../../../shared/board";
import { resourceCount, type MatchSnapshot, type ResourcePayout, type TradeMovement } from "../../../../shared/match";
import { terrainIconUrls } from "../../board/rendering/tileArtwork";
import { developmentCardColor, resourceBackColor } from "../../players/cards/CardStack";
import type { DiscardSources } from "../../players/hand/ResourcePicker";
import type { CheatId } from "../../../../shared/cheats";
import { arrivingResources, type CardFlight } from "./cardArrivals";

type Point = { x: number; y: number };
type CardAnchor = Point & { width: number; face: Element };

function flightFrames(from: Point, to: Point, startScale = 1, shrinkNearArrival = false): Keyframe[] {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const lift = Math.min(115, distance * 0.32);
  const control = {
    x: (from.x + to.x) / 2 + (to.x < from.x ? lift : -lift),
    y: (from.y + to.y) / 2 - lift,
  };
  const segments = 32;
  return Array.from({ length: segments + 1 }, (_, index) => {
    const time = index / segments;
    const remaining = 1 - time;
    const x = remaining ** 2 * from.x + 2 * remaining * time * control.x + time ** 2 * to.x;
    const y = remaining ** 2 * from.y + 2 * remaining * time * control.y + time ** 2 * to.y;
    const scaleProgress = shrinkNearArrival ? time ** 2 : Math.sin(time * Math.PI / 2);
    const scale = startScale + scaleProgress * (1 - startScale);
    return {
      transform: `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%) scale(${scale})`,
      opacity: 1,
    };
  });
}

function cardAnchor(activity: Element, target: string, reveal = false): CardAnchor | undefined {
  const card = activity.querySelector(`[data-card-target="${CSS.escape(target)}"] .card-face`);
  if (!card) return;
  const row = card.closest(".card-row");
  const rowBounds = row?.getBoundingClientRect();
  if (reveal && row instanceof HTMLElement && rowBounds) {
    const { left, right } = card.getBoundingClientRect();
    row.scrollLeft += Math.min(0, left - rowBounds.left) + Math.max(0, right - rowBounds.right);
  }
  const { left, top, width, height } = card.getBoundingClientRect();
  const center = left + width / 2;
  return {
    x: rowBounds ? Math.min(rowBounds.right, Math.max(rowBounds.left, center)) : center,
    y: top + height / 2, width, face: card,
  };
}

function flyCheatToHand(activity: HTMLElement, from: DOMRect) {
  const target = cardAnchor(activity, "hand-cheat", true);
  if (!target || !target.width || !from.width || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const flying = target.face.cloneNode(true) as HTMLElement;
  flying.classList.add("cheat-card-flight");
  flying.setAttribute("aria-hidden", "true");
  flying.style.width = `${target.width}px`;
  activity.append(flying);
  const hidden = target.face.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 700 });
  const flight = flying.animate(flightFrames(
    { x: from.x + from.width / 2, y: from.y + from.height / 2 }, target,
    Math.min(3, from.width / target.width), true,
  ), { duration: 700, easing: "ease-in-out" });
  void flight.finished.then(() => flying.remove(), () => flying.remove());
  return () => { flight.cancel(); hidden.cancel(); flying.remove(); };
}

type FlightFace = Resource | { icon?: Element; color: string } | undefined;
type PendingDiscard = MutableRefObject<{ rollId: number; sources: DiscardSources } | undefined>;
type LandResource = (resource: Resource) => void;
const cardFlightDuration = 1550;

function animateCard(
  layer: HTMLElement, width: number, face: FlightFace, frames: Keyframe[],
  duration: number, delay = 0, count = 1, onArrival?: () => void,
) {
  const flying = document.createElement("span");
  flying.className = "resource-flight";
  flying.style.width = `${width}px`;
  if (typeof face === "object") {
    flying.style.backgroundColor = face.color;
    if (face.icon) flying.append(face.icon.cloneNode(true));
    else flying.textContent = "✦";
  } else if (face) {
    flying.style.backgroundColor = resources[face].color;
    const icon = document.createElement("img");
    icon.src = terrainIconUrls[face];
    icon.alt = "";
    flying.append(icon);
  } else {
    flying.style.backgroundColor = resourceBackColor;
    flying.textContent = "?";
  }
  if (count > 1) {
    const badge = document.createElement("span");
    badge.className = "card-quantity";
    badge.textContent = String(count);
    flying.append(badge);
  }
  flying.style.opacity = "0";
  layer.append(flying);
  const animation = flying.animate(frames, {
    duration, delay,
    easing: "ease-in-out",
    fill: "forwards",
  });
  void animation.finished.then(() => {
    if (onArrival) flushSync(onArrival);
    flying.remove();
  }, () => flying.remove());
}

function bounceCardPile(pile: Element | null | undefined) {
  if (!pile?.isConnected) return;
  pile.animate([
    { transform: "translateY(0) scale(1)" },
    { transform: "translateY(-3px) scale(1.09)", offset: 0.38 },
    { transform: "translateY(0) scale(1)" },
  ], { duration: 230, easing: "ease-out" });
}

function resourceArrival(target: CardAnchor, bounce: boolean, updateCount?: () => void) {
  const pile = target.face.parentElement;
  return () => {
    updateCount?.();
    if (bounce) bounceCardPile(pile);
  };
}

function animatePayouts(layer: HTMLElement, activity: Element, update: MatchSnapshot, payouts: ResourcePayout[],
  landResource: LandResource) {
  const viewport = activity.querySelector(".board-viewport");
  if (!viewport) return;
  const bounds = viewport.getBoundingClientRect();
  const arrivals = new Set<Element>();
  let order = 0;
  for (const { tile, playerId, count } of payouts) {
    const source = update.board.tiles.find(({ q, r }) => q === tile.q && r === tile.r);
    if (!source || source.terrain === "desert" || source.terrain === "gold") continue;
    const resource = source.terrain;
    const own = playerId === update.yourId;
    const target = own ? `hand-${resource}` : `player-${playerId}-resources`;
    const to = cardAnchor(activity, target);
    const tileAnchor = viewport.querySelector(`[data-board-tile="${tile.q},${tile.r}"]`);
    if (!to || !tileAnchor) continue;

    const origin = tileAnchor.getBoundingClientRect();
    const from = {
      x: Math.min(bounds.right, Math.max(bounds.left, origin.left)),
      y: Math.min(bounds.bottom, Math.max(bounds.top, origin.top)),
    };
    const frames = flightFrames(from, to, 1.5, true);

    for (let index = 0; index < count; index++) {
      const bounce = !arrivals.has(to.face);
      arrivals.add(to.face);
      animateCard(layer, to.width, resource, frames, 1850, Math.min(order++ * 90, 935),
        1, resourceArrival(to, bounce, own ? () => landResource(resource) : undefined));
    }
  }
}

function animateExchange(layer: HTMLElement, activity: Element, trade: Omit<TradeMovement, "type">, landResource: LandResource) {
  const { give, receive, otherPlayerId } = trade;
  for (const [cards, returning] of [[give, false], [receive, true]] as const) {
    const interval = Math.min(75, 935 / Math.max(1, resourceCount(cards) - 1));
    let delay = returning ? 210 : 0;
    for (const resource of resourceTypes) {
      const count = cards[resource] ?? 0;
      if (!count) continue;

      const hand = cardAnchor(activity, `hand-${resource}`);
      const other = cardAnchor(activity, otherPlayerId ? `player-${otherPlayerId}-resources` : `bank-${resource}`);
      if (!hand || !other) continue;
      const [from, to] = returning ? [other, hand] : [hand, other];
      const frames = flightFrames(from, to, from.width / to.width);

      for (let index = 0; index < count; index++) {
        animateCard(layer, to.width, resource, frames, cardFlightDuration, delay,
          1, resourceArrival(to, index === 0, returning ? () => landResource(resource) : undefined));
        delay += interval;
      }
    }
  }
}

function animateMovement(layer: HTMLElement, activity: Element, update: MatchSnapshot, landResource: LandResource,
  landDevelopment: () => void, pendingDiscard?: PendingDiscard) {
  const bankPayout = update.resourceChoiceCards ?? update.takeTwoCards;
  if (bankPayout) {
    animateExchange(layer, activity, { give: {}, receive: bankPayout }, landResource);
    return;
  }
  if (update.takeAllMovements?.length) {
    for (const { fromPlayerId, toPlayerId, resource, count } of update.takeAllMovements) {
      animateTransfer(layer, activity, update.yourId, fromPlayerId, toPlayerId, resource, count, landResource);
    }
    return;
  }
  const tilePayouts = [...(update.setupPayouts ?? []), ...(update.discoveryPayouts ?? [])];
  if (tilePayouts.length) {
    animatePayouts(layer, activity, update, tilePayouts, landResource);
    return;
  }
  if (update.tradeMovement) {
    animateExchange(layer, activity, update.tradeMovement, landResource);
    return;
  }
  const movement = update.cardMovement;
  if (!movement) return;

  if (movement.type === "purchase") {
    const from = cardAnchor(activity, "buy-development");
    const stack = cardAnchor(activity, `hand-development-${movement.card}`, true);
    const to = stack ?? cardAnchor(activity, `hand-${resourceTypes[resourceTypes.length - 1]}`);
    const icon = stack?.face.querySelector(".development-icon");
    if (from && to) {
      animateCard(layer, to.width, { icon: icon ?? undefined, color: developmentCardColor },
        flightFrames(from, to, from.width / to.width), cardFlightDuration, 0, 1, landDevelopment);
    }
    return;
  }

  if (movement.type === "theft") {
    const { fromPlayerId, toPlayerId, resource } = movement;
    animateTransfer(layer, activity, update.yourId, fromPlayerId, toPlayerId, resource, 1, landResource);
    return;
  }

  const pending = pendingDiscard?.current;
  const sources = !movement.automatic && pending?.rollId === movement.rollId ? pending.sources : undefined;
  if (pendingDiscard && pending?.rollId === movement.rollId) pendingDiscard.current = undefined;
  let order = 0;
  for (const resource of resourceTypes) {
    const count = movement.cards[resource] ?? 0;
    if (count === 0) continue;
    const box = sources?.[resource];
    const from = box
      ? { x: box.left + box.width / 2, y: box.top + box.height / 2, width: box.width }
      : cardAnchor(activity, `hand-${resource}`);
    if (!from) continue;
    const frames = [
      { transform: `translate3d(${from.x}px, ${from.y}px, 0) translate(-50%, -50%)`, opacity: 1 },
      { transform: `translate3d(${-from.width}px, ${from.y - 36}px, 0) translate(-50%, -50%) rotate(-18deg)`, opacity: 1 },
    ];
    animateCard(layer, from.width, resource, frames, 1050, order++ * 55, count);
  }
}

function animateTransfer(
  layer: HTMLElement, activity: Element, viewerId: string, fromPlayerId: string, toPlayerId: string,
  resource: Resource | undefined, count: number, landResource: LandResource,
) {
  const target = (id: string) => id === viewerId && resource ? `hand-${resource}` : `player-${id}-resources`;
  const from = cardAnchor(activity, target(fromPlayerId));
  const to = cardAnchor(activity, target(toPlayerId));
  if (!from || !to) return;
  const frames = flightFrames(from, to, from.width / to.width);
  const interval = Math.min(75, 935 / Math.max(1, count - 1));
  const onArrival = toPlayerId === viewerId && resource ? () => landResource(resource) : undefined;
  for (let index = 0; index < count; index++) {
    animateCard(layer, to.width, resource, frames, cardFlightDuration, index * interval,
      1, resourceArrival(to, index === 0, onArrival));
  }
}

export function CardFlights({ cheatDraftOpen, selectedCheat, cardMovements, deferRollFeedback, consumeCardMovements, landResourceCard, cardLanded, pendingDiscard }: {
  cheatDraftOpen: boolean;
  selectedCheat?: CheatId;
  cardMovements: CardFlight[];
  deferRollFeedback: boolean;
  consumeCardMovements: (revision: number) => void;
  landResourceCard: (revision: number, resource: Resource) => void;
  cardLanded: () => void;
  pendingDiscard?: PendingDiscard;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const flights = useRef(new Map<number, Animation[]>());
  const wasPickingCheat = useRef(cheatDraftOpen);

  useLayoutEffect(() => {
    const picked = wasPickingCheat.current && !cheatDraftOpen && selectedCheat;
    wasPickingCheat.current = cheatDraftOpen;
    if (!picked) return;
    const activity = layerRef.current?.closest<HTMLElement>(".activity");
    const overlay = activity?.querySelector<HTMLElement>(".cheat-draft-overlay");
    const source = overlay?.hasAttribute("data-show-map")
      ? overlay.querySelector(".cheat-map-toggle")
      : overlay?.querySelector(`[data-cheat-offer="${picked}"]`);
    if (activity && source) return flyCheatToHand(activity, source.getBoundingClientRect());
  }, [cheatDraftOpen, selectedCheat]);


  useEffect(() => {
    const layer = layerRef.current;
    const activity = layer?.closest(".activity");
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const [revision, animations] of flights.current) {
      if (cardMovements.some((update) => update.revision === revision)) continue;
      animations.forEach((animation) => animation.cancel());
      flights.current.delete(revision);
    }
    for (const update of cardMovements) {
      if (flights.current.has(update.revision) || deferRollFeedback) continue;
      let remaining = resourceCount(arrivingResources(update)) + Number(update.cardMovement?.type === "purchase");
      function playArrival() {
        if (remaining <= 0) return;
        remaining -= 1;
        cardLanded();
      }

      if (!layer || !activity || reducedMotion) {
        flights.current.set(update.revision, []);
        while (remaining > 0) playArrival();
        consumeCardMovements(update.revision);
        continue;
      }
      const before = new Set(layer.getAnimations({ subtree: true }));
      const landResource: LandResource = (resource) => {
        landResourceCard(update.revision, resource);
        playArrival();
      };
      if (update.animateRoll && update.roll?.payouts?.length) {
        animatePayouts(layer, activity, update, update.roll.payouts, landResource);
      }
      animateMovement(layer, activity, update, landResource, playArrival, pendingDiscard);
      const animations = layer.getAnimations({ subtree: true }).filter((animation) => !before.has(animation));
      flights.current.set(update.revision, animations);
      void Promise.allSettled(animations.map((animation) => animation.finished)).then((results) => {
        if (flights.current.get(update.revision) !== animations) return;
        const completed = results.every(({ status }) => status === "fulfilled");
        if (completed) {
          while (remaining > 0) playArrival();
        }
        const movement = update.cardMovement;
        if (completed && animations.length > 0 && movement?.type === "purchase") {
          // The first card of a development type mounts when the purchase flight is consumed.
          flushSync(() => consumeCardMovements(update.revision));
          const target = cardAnchor(activity, `hand-development-${movement.card}`, true);
          bounceCardPile(target?.face.parentElement);
        } else {
          consumeCardMovements(update.revision);
        }
      });
    }
  }, [cardMovements, deferRollFeedback, consumeCardMovements, landResourceCard, cardLanded, pendingDiscard]);

  return <div ref={layerRef} className="resource-flight-layer" aria-hidden="true" />;
}
