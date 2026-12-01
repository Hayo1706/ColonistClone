import { useLayoutEffect, useRef } from "react";
import type { Board, BoardTile } from "../../../shared/board";
import { getBoardView, type BoardCamera } from "./drawBoard";
import { hexCenter } from "./hexGeometry";
import { RobberPawn } from "./RobberPawn";

type PawnPosition = { x: number; y: number; size: number };
type PawnMotion = { from: PawnPosition; to: PawnPosition; startedAt: number };
const duration = 300;

export function BoardRobber({ board, tile, width, height, top, camera, animate }: {
  board: Board;
  tile: BoardTile;
  width: number;
  height: number;
  top: number;
  camera: BoardCamera;
  animate: boolean;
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
    const live = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!live || !wasLive.current) {
      motion.current = undefined;
    } else if (current.current && before && (before.x !== x || before.y !== y || before.size !== size)) {
      motion.current = { from: current.current, to: next, startedAt: performance.now() };
    }
    wasLive.current = live;
    destination.current = next;
    element.style.width = `${size * scale}px`;
    let frame = 0;

    function render(now: number) {
      if (!element) return;
      const movement = motion.current;
      let point = next;
      if (movement) {
        const progress = Math.min(1, (now - movement.startedAt) / duration);
        const { from, to } = movement;
        point = {
          x: from.x + (to.x - from.x) * progress,
          y: from.y + (to.y - from.y) * progress,
          size: from.size + (to.size - from.size) * progress,
        };
        if (progress === 1) motion.current = undefined;
        else frame = requestAnimationFrame(render);
      }
      current.current = point;
      element.style.transform = `translate3d(${originX + point.x * scale}px, ${top + originY + point.y * scale}px, 0) translate(-50%, -50%) scale(${point.size / size})`;
    }

    render(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [animate, x, y, size, scale, originX, originY, top]);

  return <div ref={marker} className="board-robber" aria-hidden="true"><RobberPawn /></div>;
}
