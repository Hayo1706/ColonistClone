import { useLayoutEffect, useRef } from "react";

type Tile = { element: HTMLLIElement; id: string; left: number; width: number };
const timing = { duration: 230, easing: "cubic-bezier(0.2, 0.75, 0.25, 1)", fill: "both" } as const;
const arrivalDuration = 320;
const concealed = "inset(0 100% 0 0)";
const revealed = "inset(0 0 0 0)";

export function useSeatTileMotion() {
  const track = useRef<HTMLUListElement>(null);
  const overlay = useRef<HTMLUListElement>(null);
  const previous = useRef<Tile[]>([]);
  const slides = useRef(new WeakMap<HTMLElement, Animation>());

  useLayoutEffect(() => {
    const row = track.current;
    const layer = overlay.current;
    if (!row || !layer) return;
    const before = previous.current;
    const after = Array.from(row.querySelectorAll<HTMLLIElement>("[data-seat-tile]"), (element) => ({
      element, id: element.dataset.seatTile ?? "", left: element.offsetLeft, width: element.offsetWidth,
    })).sort((a, b) => a.left - b.left);
    previous.current = after;
    if (!before.length || !after[0]?.width || before[0].width !== after[0].width ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (after.every((tile, index) => tile.id === before[index]?.id)) return;

    const oldPlayers = new Map(before.filter(({ id }) => id).map((tile) => [tile.id, tile]));
    const newPlayers = new Set(after.map(({ id }) => id).filter(Boolean));
    const arriving = after.filter(({ id }) => id && !oldPlayers.has(id));
    const leaving = [...oldPlayers.values()].filter(({ id }) => !newPlayers.has(id));
    const oldEmpty = before.filter(({ id }) => !id);
    const newEmpty = after.filter(({ id }) => !id);
    const replaced = [...oldEmpty].sort((a, b) => Number(arriving.some((tile) => tile.left === b.left)) -
      Number(arriving.some((tile) => tile.left === a.left))).slice(0, Math.max(0, oldEmpty.length - newEmpty.length));
    const remainingEmpty = oldEmpty.filter((tile) => !replaced.includes(tile));

    function overlayAnimation(element: HTMLElement, frames: Keyframe[]) {
      layer?.append(element);
      void element.animate(frames, timing).finished.then(() => element.remove(), () => element.remove());
    }

    for (const tile of [...leaving, ...replaced]) {
      const ghost = tile.element.cloneNode(true) as HTMLLIElement;
      ghost.removeAttribute("data-seat-tile");
      ghost.inert = true;
      ghost.style.left = `${tile.left}px`;
      ghost.style.width = `${tile.width}px`;
      overlayAnimation(ghost, [{ clipPath: revealed }, { clipPath: concealed }]);
    }

    for (const tile of after) {
      const old = tile.id ? oldPlayers.get(tile.id) : remainingEmpty.shift();
      const { element } = tile;
      if (old) {
        const slide = slides.current.get(element);
        const transform = slide && getComputedStyle(element).transform;
        const offset = transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m41 : 0;
        slide?.cancel();
        const distance = old.left + offset - tile.left;
        if (distance) slides.current.set(element, element.animate(
          [{ transform: `translateX(${distance}px)` }, { transform: "translateX(0)" }],
          { ...timing, fill: "backwards" },
        ));
      } else if (tile.id) {
        element.animate([{ clipPath: concealed }, { clipPath: revealed }],
          { ...timing, duration: arrivalDuration, delay: timing.duration, fill: "backwards" });
      } else {
        element.animate([{ transform: "translateX(100%)", opacity: 0 }, { transform: "translateX(0)", opacity: 1 }],
          { ...timing, fill: "backwards" });
      }
    }
  });

  return { track, overlay };
}
