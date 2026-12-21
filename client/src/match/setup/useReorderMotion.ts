import { useLayoutEffect, useRef } from "react";

type Position = { left: number; top: number; index: number };

export function useReorderMotion() {
  const track = useRef<HTMLDivElement>(null);
  const previous = useRef<{ width: number; positions: Map<HTMLElement, Position> }>();
  const animations = useRef(new WeakMap<HTMLElement, Animation>());

  useLayoutEffect(() => {
    const row = track.current;
    if (!row) return;

    const before = previous.current;
    const width = row.clientWidth;
    const cards = Array.from(row.children) as HTMLElement[];
    const positions = new Map(cards.map((card, index) => [
      card, { left: card.offsetLeft, top: card.offsetTop, index },
    ]));
    previous.current = { width, positions };

    if (!width || before?.width !== width || before.positions.size !== cards.length ||
        cards.some((card) => !before.positions.has(card)) ||
        cards.every((card, index) => before.positions.get(card)?.index === index) ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    // Keyed cards are already in their new DOM order. Animate from where they were drawn.
    for (const [card, oldPosition] of before.positions) {
      const next = positions.get(card)!;
      const active = animations.current.get(card);
      const transform = active && getComputedStyle(card).transform;
      const offset = transform && transform !== "none" ? new DOMMatrixReadOnly(transform) : undefined;
      active?.cancel();

      const x = oldPosition.left - next.left + (offset?.m41 ?? 0);
      const y = oldPosition.top - next.top + (offset?.m42 ?? 0);
      if (!x && !y) continue;

      const zIndex = Math.abs(oldPosition.index - next.index);
      animations.current.set(card, card.animate([
        { transform: `translate(${x}px, ${y}px)`, zIndex },
        { transform: "translate(0, 0)", zIndex },
      ], { duration: 560, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)" }));
    }
  });

  return track;
}
