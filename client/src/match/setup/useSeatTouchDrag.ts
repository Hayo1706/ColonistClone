import { useEffect, useLayoutEffect, useRef, type TouchEvent } from "react";
import { scrollSeatRow } from "./seatDragScrolling";

const holdMs = 280;

export function useSeatTouchDrag({ start, move, finish }: {
  start: (id: string, index: number) => void;
  move: (x: number) => void;
  finish: (commit: boolean) => void;
}) {
  const callbacks = useRef({ start, move, finish });
  const cancel = useRef<() => void>();
  const suppressClick = useRef(false);

  useLayoutEffect(() => {
    callbacks.current = { start, move, finish };
  }, [start, move, finish]);
  useEffect(() => () => cancel.current?.(), []);

  function hold(event: TouchEvent<HTMLButtonElement>, id: string, index: number) {
    suppressClick.current = false;
    if (event.touches.length !== 1) return;
    cancel.current?.();
    const tile = event.currentTarget.closest<HTMLElement>(".player-seat-card");
    const scroller = tile?.closest<HTMLElement>(".seat-picker-scroll");
    const dialog = tile?.closest<HTMLDialogElement>("dialog");
    if (!tile || !scroller || !dialog) return;
    const startTouch = event.changedTouches[0];
    if (!startTouch) return;
    const { identifier, clientX, clientY } = startTouch;
    let x = clientX;
    let y = clientY;
    let frame = 0;
    let ghost: HTMLDivElement | undefined;
    let grabX = 0;
    let grabY = 0;

    function follow() {
      if (ghost) ghost.style.transform = `translate3d(${x - grabX}px, ${y - grabY}px, 0)`;
      callbacks.current.move(x);
    }

    function scroll() {
      if (!ghost || !scroller) return;
      if (scrollSeatRow(scroller, x)) follow();
      frame = requestAnimationFrame(scroll);
    }

    const timer = window.setTimeout(() => {
      if (!tile.isConnected || !dialog.open) {
        complete(false);
        return;
      }
      const bounds = tile.getBoundingClientRect();
      grabX = x - bounds.left;
      grabY = y - bounds.top;
      ghost = document.createElement("div");
      ghost.className = "seat-touch-ghost";
      ghost.style.width = `${bounds.width}px`;
      ghost.inert = true;
      ghost.setAttribute("aria-hidden", "true");
      const image = tile.cloneNode(true);
      ghost.append(image);
      dialog.append(ghost);
      suppressClick.current = true;
      callbacks.current.start(id, index);
      follow();
      scroll();
    }, holdMs);

    function complete(commit: boolean) {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
      document.removeEventListener("contextmenu", onContextMenu);
      cancel.current = undefined;
      if (ghost) {
        ghost.remove();
        ghost = undefined;
        callbacks.current.finish(commit);
      }
    }

    function onMove(next: globalThis.TouchEvent) {
      const touch = Array.from(next.touches).find((item) => item.identifier === identifier);
      if (!touch || next.touches.length !== 1) {
        complete(false);
        return;
      }
      x = touch.clientX;
      y = touch.clientY;
      if (!ghost) {
        if (Math.hypot(x - clientX, y - clientY) > 8) complete(false);
        return;
      }
      if (next.cancelable) next.preventDefault();
      follow();
    }

    function onEnd(next: globalThis.TouchEvent) {
      if (!Array.from(next.changedTouches).some((item) => item.identifier === identifier)) return;
      if (ghost && next.cancelable) next.preventDefault();
      complete(next.type === "touchend");
    }

    function onContextMenu(next: MouseEvent) {
      next.preventDefault();
    }

    cancel.current = () => complete(false);
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: false });
    document.addEventListener("touchcancel", onEnd);
    document.addEventListener("contextmenu", onContextMenu);
  }

  return { hold, suppressClick };
}
