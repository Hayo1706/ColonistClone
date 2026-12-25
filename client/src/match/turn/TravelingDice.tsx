import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { diceTravelMs } from "./useCenteredDice";

// Between the active seat and the dice.
const dockGap = 9;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** Moves the dice to the middle of the board, or to the active seat: on the dice line, or beside the seat without one. */
export function TravelingDice({ seat, center, seats, line, children }: {
  seat: number;
  center: boolean;
  seats: RefObject<HTMLElement>;
  line?: RefObject<HTMLElement>;
  children: ReactNode;
}) {
  const dice = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = dice.current;
    const list = seats.current;
    const body = element?.firstElementChild;
    const track = line?.current;
    const seatElement = list?.children[seat];
    const activity = element?.closest(".activity");
    if (!element || !(body instanceof HTMLElement) || !list || !seatElement || !activity) return;
    const place = () => {
      const frame = activity.querySelector(".board-frame")?.getBoundingClientRect();
      const { left, top, width, height, right, bottom } = (track ?? list).getBoundingClientRect();
      const target = seatElement.getBoundingClientRect();
      let x = left + width / 2;
      let y = top + height / 2;
      if (center && frame) {
        x = frame.left + frame.width / 2;
        y = frame.top + frame.height / 2;
      } else if (!track || height > width) {
        if (!track) x = target.right + dockGap + body.offsetWidth / 2;
        y = clamp(target.top + target.height / 2, top, bottom);
      } else {
        x = clamp(target.left + target.width / 2, left, right);
      }
      element.style.translate = `${x}px ${y}px`;
      if (element.dataset.placed === undefined) {
        // Apply the first position before transitions are on, so the dice don't fly in from the corner.
        element.getBoundingClientRect();
        element.dataset.placed = "";
      }
    };
    place();
    const observer = new ResizeObserver(place);
    for (const watched of [activity, track ?? list, seatElement]) observer.observe(watched);
    list.addEventListener("scroll", place);
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", place);
    };
  }, [seat, center, seats, line]);

  return (
    <div ref={dice} className="traveling-dice" data-center={center || undefined}
      style={{ "--dice-travel": `${diceTravelMs}ms` } as CSSProperties}>
      <div className="traveling-dice-body">{children}</div>
    </div>
  );
}
