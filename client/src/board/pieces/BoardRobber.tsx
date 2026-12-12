import { useLayoutEffect, useRef } from "react";
import type { Board, BoardTile } from "../../../../shared/board";
import { getBoardView, type BoardCamera } from "../rendering/drawBoard";
import { hexCenter } from "../rendering/hexGeometry";
import { RobberPawn } from "./RobberPawn";

type PawnPosition = { x: number; y: number; size: number };
type PawnMotion = { from: PawnPosition; to: PawnPosition; startedAt: number };
const duration = 300;

export function BoardRobber({ board, tile, width, height, top, camera, animate, onMoveEnd }: {
  board: Board;
  tile: BoardTile;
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
  const size = hasBadge ? 0.46 : 0.56;

  useLayoutEffect(() => {
    const element = marker.current;
    if (!element) return;
    const next = { x, y, size };
    const before = destination.current;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const moved = animate && wasLive.current && before !== undefined && (before.x !== x || before.y !== y);
    if (!animate || !wasLive.current || reducedMotion) {
      motion.current = undefined;
    } else if (current.current && moved) {
      motion.current = { from: current.current, to: next, startedAt: performance.now() };
    }
    wasLive.current = animate;
    destination.current = next;
    element.style.width = `${size * scale}px`;
    let frame = 0;

    function render(now: number) {
      if (!element) return;
      const movement = motion.current;
      let point = next;
      let landed = false;
      if (movement) {
        const progress = Math.min(1, (now - movement.startedAt) / duration);
        const { from, to } = movement;
        point = {
          x: from.x + (to.x - from.x) * progress,
          y: from.y + (to.y - from.y) * progress,
          size: from.size + (to.size - from.size) * progress,
        };
        if (progress === 1) {
          motion.current = undefined;
          landed = true;
        }
        else frame = requestAnimationFrame(render);
      }
      current.current = point;
      element.style.transform = `translate3d(${originX + point.x * scale}px, ${top + originY + point.y * scale}px, 0) translate(-50%, -50%) scale(${point.size / size})`;
      if (landed) onMoveEnd?.();
    }

    render(performance.now());
    if (reducedMotion && moved) onMoveEnd?.();
    return () => cancelAnimationFrame(frame);
  }, [animate, x, y, size, scale, originX, originY, top, onMoveEnd]);

  return <div ref={marker} className="board-robber" aria-hidden="true"><RobberPawn /></div>;
}
