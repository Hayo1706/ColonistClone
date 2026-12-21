import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Board, BoardPosition, BoardTile } from "../../../../shared/board";
import { getBoardView, type BoardCamera } from "../rendering/drawBoard";
import { hexCenter } from "../rendering/hexGeometry";
import { RobberPawn } from "./RobberPawn";

type PawnPosition = { x: number; y: number };
type PawnMotion = { from: PawnPosition; to: PawnPosition; startedAt: number; duration: number };
const speed = 0.024;
const pawnSize = 0.5;

// Also carries the Seafarers pirate across the sea, with the pirate ship as its piece.
export function BoardRobber({ board, tile, width, height, top, camera, animate, onMoveEnd, children, className = "board-robber", size = pawnSize }: {
  board: Board;
  tile: BoardPosition & Pick<BoardTile, "productionNumber">;
  children?: ReactNode;
  className?: string;
  size?: number;
  width: number;
  height: number;
  top: number;
  camera: BoardCamera;
  animate: boolean;
  onMoveEnd?: () => void;
}) {
  const marker = useRef<HTMLDivElement>(null);
  const current = useRef<PawnPosition>();
  const destination = useRef<PawnPosition>();
  const motion = useRef<PawnMotion>();
  const wasLive = useRef(false);
  const { scale, originX, originY } = getBoardView(board, width, height, camera);
  const center = hexCenter(tile);
  const hasBadge = tile.productionNumber !== undefined;
  const x = center.x + (hasBadge ? 0.55 : 0);
  const y = center.y + 0.27;

  useLayoutEffect(() => {
    const element = marker.current;
    if (!element) return;
    const next = { x, y };
    const before = destination.current;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moved = animate && wasLive.current && before !== undefined && (before.x !== x || before.y !== y);
    if (!animate || !wasLive.current || reducedMotion) {
      motion.current = undefined;
    } else if (current.current && moved) {
      const from = current.current;
      const distance = Math.hypot(next.x - from.x, next.y - from.y);
      motion.current = { from, to: next, startedAt: performance.now(), duration: distance / speed };
    }
    wasLive.current = animate;
    destination.current = next;
    let frame = 0;

    function render(now: number) {
      if (!element) return;
      const movement = motion.current;
      let point = next;
      let landed = false;
      if (movement) {
        const progress = movement.duration === 0 ? 1 : Math.min(1, (now - movement.startedAt) / movement.duration);
        const { from, to } = movement;
        point = {
          x: from.x + (to.x - from.x) * progress,
          y: from.y + (to.y - from.y) * progress,
        };
        if (progress === 1) {
          motion.current = undefined;
          landed = true;
        }
        else frame = requestAnimationFrame(render);
      }
      current.current = point;
      element.style.transform = `translate3d(${originX + point.x * scale}px, ${top + originY + point.y * scale}px, 0) translate(-50%, -50%)`;
      if (landed) {
        // A little hop and squash as the pawn lands.
        element.firstElementChild?.animate([
          { translate: "0 0", scale: "1 1" },
          { translate: "0 -14%", scale: "0.96 1.04", offset: 0.4 },
          { translate: "0 0", scale: "1.1 0.9", offset: 0.75 },
          { translate: "0 0", scale: "1 1" },
        ], { duration: 320, easing: "ease-out" });
        onMoveEnd?.();
      }
    }

    render(performance.now());
    if (reducedMotion && moved) onMoveEnd?.();
    return () => cancelAnimationFrame(frame);
  }, [animate, x, y, scale, originX, originY, top, onMoveEnd]);

  return <div ref={marker} className={className} style={{ width: size * scale }} aria-hidden="true">
    {children ?? <RobberPawn />}
  </div>;
}
