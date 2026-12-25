import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import type { Board } from "../../../shared/board";
import { getBoardView, initialCamera, maxZoom, type BoardCamera } from "./rendering/drawBoard";

type Point = { x: number; y: number };
type CameraChange = (current: BoardCamera, bounds: DOMRect) => BoardCamera;
const minZoom = 0.7;
const dragThreshold = 5;
// Wait until a zoom has clearly stopped. Mouse wheel notches often arrive more than 60 ms apart, and people
// often pinch several times in a row.
const settleMs = 180;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function center(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function zoomFrom(camera: BoardCamera, bounds: DOMRect, from: Point, to: Point, factor: number) {
  const zoom = clamp(camera.zoom * factor, minZoom, maxZoom);
  const ratio = zoom / camera.zoom;
  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;
  return {
    zoom,
    panX: to.x - centerX - (from.x - centerX - camera.panX) * ratio,
    panY: to.y - centerY - (from.y - centerY - camera.panY) * ratio,
  };
}

export function useBoardCamera(board: Board) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState(initialCamera);
  const [panning, setPanning] = useState(false);
  // The zoom before a pinch, wheel or keyboard zoom that has not settled yet. Sizes that stay the same on
  // screen at every zoom follow the settled zoom, so they are not laid out again on every frame.
  const [zoomedFrom, setZoomedFrom] = useState<number>();
  const settledZoom = zoomedFrom ?? camera.zoom;
  const settleTimer = useRef<ReturnType<typeof setTimeout>>();
  const renderedZoom = useRef(initialCamera.zoom);
  const pointers = useRef(new Map<number, Point>());
  const dragStart = useRef<Point>();
  const dragged = useRef(false);
  const emptyTapPointer = useRef<number>();
  const lastEmptyTap = useRef<Point & { time: number }>();
  const pendingChanges = useRef<CameraChange[]>([]);
  const pendingFrame = useRef<number>();

  useLayoutEffect(() => {
    renderedZoom.current = settledZoom;
  }, [settledZoom]);

  const settle = useCallback(() => {
    clearTimeout(settleTimer.current);
    // A finger or button that is still down settles the zoom when it lifts.
    if (!pointers.current.size) setZoomedFrom(undefined);
  }, []);

  const settleSoon = useCallback(() => {
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(settle, settleMs);
  }, [settle]);

  const startZoom = useCallback(() => {
    setZoomedFrom((current) => current ?? renderedZoom.current);
    settleSoon();
  }, [settleSoon]);

  const applyChanges = useCallback(() => {
    pendingFrame.current = undefined;
    const changes = pendingChanges.current;
    pendingChanges.current = [];
    const bounds = frameRef.current?.getBoundingClientRect();
    if (!changes.length || !bounds || !bounds.width || !bounds.height) return;
    const apply = (current: BoardCamera, change: CameraChange) => {
      const next = change(current, bounds);
      const { boardWidth, boardHeight } = getBoardView(board, bounds.width, bounds.height, next);
      const limitX = (bounds.width + boardWidth) / 2 - Math.min(bounds.width / 3, boardWidth / 2, 120);
      const limitY = (bounds.height + boardHeight) / 2 - Math.min(bounds.height / 3, boardHeight / 2, 120);
      const panX = clamp(next.panX, -limitX, limitX);
      const panY = clamp(next.panY, -limitY, limitY);
      return next.zoom === current.zoom && panX === current.panX && panY === current.panY
        ? current : { zoom: next.zoom, panX, panY };
    };
    // Render before this frame paints rather than in a later task.
    flushSync(() => setCamera((current) => changes.reduce(apply, current)));
  }, [board]);

  // Pointer and wheel events can arrive several times per frame, mostly in Firefox. Render the
  // board once per frame with all of them applied.
  const update = useCallback((change: CameraChange) => {
    pendingChanges.current.push(change);
    pendingFrame.current ??= requestAnimationFrame(applyChanges);
  }, [applyChanges]);

  const cancelUpdates = useCallback(() => {
    if (pendingFrame.current !== undefined) cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = undefined;
    pendingChanges.current = [];
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    const frame = frameRef.current;
    if (!viewport || !frame) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const { deltaMode, deltaY } = event;
      const delta = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 120 : 1);
      if (!delta) return;
      startZoom();
      const point = { x: event.clientX, y: event.clientY };
      update((current, bounds) => zoomFrom(current, bounds, point, point, Math.exp(-clamp(delta, -200, 200) / 450)));
    }
    const observer = new ResizeObserver(() => update((current) => current));
    observer.observe(frame);
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("wheel", wheel);
    };
  }, [startZoom, update]);

  useEffect(() => () => {
    clearTimeout(settleTimer.current);
    cancelUpdates();
  }, [cancelUpdates]);

  function pan(dx: number, dy: number) {
    update((current) => ({ ...current, panX: current.panX + dx, panY: current.panY + dy }));
  }

  function zoomBy(factor: number) {
    startZoom();
    update((current, bounds) => {
      const anchor = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      return zoomFrom(current, bounds, anchor, anchor, factor);
    });
  }

  function reset() {
    settle();
    cancelUpdates();
    lastEmptyTap.current = undefined;
    setCamera(initialCamera);
  }

  function beginDrag(viewport: HTMLDivElement) {
    dragged.current = true;
    lastEmptyTap.current = undefined;
    setPanning(true);
    for (const id of pointers.current.keys()) {
      if (!viewport.hasPointerCapture(id)) viewport.setPointerCapture(id);
    }
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 1) {
      dragged.current = false;
      dragStart.current = point;
      const emptyTouch = event.pointerType === "touch" && event.target === event.currentTarget;
      emptyTapPointer.current = emptyTouch ? event.pointerId : undefined;
      if (!emptyTouch) lastEmptyTap.current = undefined;
    } else {
      beginDrag(event.currentTarget);
      startZoom();
    }
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) return;
      const previousDistance = Math.max(1, Math.hypot(previous.x - other.x, previous.y - other.y));
      const factor = Math.hypot(next.x - other.x, next.y - other.y) / previousDistance;
      update((current, bounds) => zoomFrom(current, bounds, center(previous, other), center(next, other), factor));
      return;
    }
    const from = dragged.current ? previous : dragStart.current ?? previous;
    if (!dragged.current && Math.hypot(next.x - from.x, next.y - from.y) < dragThreshold) return;
    if (!dragged.current) beginDrag(event.currentTarget);
    pan(next.x - from.x, next.y - from.y);
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (emptyTapPointer.current === event.pointerId) emptyTapPointer.current = undefined;
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size > 0) return;
    setPanning(false);
    if (zoomedFrom !== undefined) settleSoon();
  }

  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragged.current && emptyTapPointer.current === event.pointerId && event.target === event.currentTarget) {
      const next = { x: event.clientX, y: event.clientY, time: performance.now() };
      lastEmptyTap.current = next;

    }
    pointerEnd(event);
  }

  function suppressDragClick(event: MouseEvent<HTMLDivElement>) {
    if (dragged.current && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case "+": case "=": zoomBy(1.25); break;
      case "-": zoomBy(0.8); break;
      case "0": reset(); break;
      case "ArrowLeft": pan(35, 0); break;
      case "ArrowRight": pan(-35, 0); break;
      case "ArrowUp": pan(0, 35); break;
      case "ArrowDown": pan(0, -35); break;
      default: return;
    }
    event.preventDefault();
  }

  return {
    camera, panning, viewportRef, frameRef,
    settledZoom,
    zooming: zoomedFrom !== undefined,
    events: {
      onPointerDown: pointerDown, onPointerMove: pointerMove, onPointerUp: pointerUp,
      onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
        lastEmptyTap.current = undefined;
        pointerEnd(event);
      },
      onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) pointerEnd(event);
      },
      onPointerLeave: (event: PointerEvent<HTMLDivElement>) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) pointerEnd(event);
      },
      onClickCapture: suppressDragClick, onKeyDown: keyDown,
    },
  };
}
