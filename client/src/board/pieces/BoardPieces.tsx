import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { samePosition, startingRobberTile, terrains, tileMatchesRoll, type Board, type BoardPosition } from "../../../../shared/board";
import { boardGraph, tileVertices, type BoardEdge, type Vertex } from "../../../../shared/boardGraph";
import type { BuildKind, MatchSnapshot } from "../../../../shared/match";
import { getBoardView, type BoardCamera } from "../rendering/drawBoard";
import { hexCenter, latticePoint } from "../rendering/hexGeometry";
import { seatColor } from "../../match/seatColors";
import { BuildingIcon } from "./BuildingIcon";
import { animatePlacement } from "./animatePlacement";
import { BuildCost } from "../../players/build/BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "../../players/build/buildCostAnchor";
import { playerLongestRoadPath } from "../../../../shared/longestRoad";

export type PieceOverlay = {
  snapshot: MatchSnapshot;
  connected: boolean;
  selection?: BuildKind;
  pieceLanded: (kind: BuildKind) => void;
  pulseRoll?: MatchSnapshot;
  hideProductionShade?: boolean;
  directBuild?: boolean;
  highlightedRoadOwner?: string;
  selectTarget: (kind: BuildKind, target: string) => void;
  moveRobber?: (tile: BoardPosition) => void;
};

type PlacementPreview = { kind: BuildKind; target: string; revision: number; camera: BoardCamera; touch?: true };

function closestBuildButton(fallback: HTMLButtonElement, x: number, y: number) {
  const layer = fallback.closest(".board-pieces");
  let closest = fallback;
  let distance = Infinity;
  // Rotated road buttons can overlap near vertices. Prefer the indicator nearest the tap.
  for (const element of document.elementsFromPoint(x, y)) {
    if (!(element instanceof HTMLButtonElement) || !element.dataset.buildTarget || !layer?.contains(element)) continue;
    const bounds = element.getBoundingClientRect();
    const next = Math.hypot(x - (bounds.left + bounds.width / 2), y - (bounds.top + bounds.height / 2));
    if (next < distance) {
      closest = element;
      distance = next;
    }
  }
  return closest;
}

export const BoardPieces = memo(function BoardPieces({ board, width, height, top, camera, snapshot, connected, selection, pieceLanded, pulseRoll, hideProductionShade, directBuild, highlightedRoadOwner, selectTarget, moveRobber }: PieceOverlay & {
  board: Board;
  width: number;
  height: number;
  top: number;
  camera: BoardCamera;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const previous = useRef<{ keys: Set<string>; connected: boolean }>();
  const placementInput = useRef<"touch" | "pointer" | "keyboard">();
  const emptyTouch = useRef<{ id: number; x: number; y: number }>();
  const lastEmptyTouch = useRef<{ x: number; y: number; time: number }>();
  const coarsePointer = useMemo(() => matchMedia("(hover: none) and (pointer: coarse)"), []);
  const { buildings, roads } = snapshot;
  const [hover, setHover] = useState<{ anchor: BuildCostAnchor; revision: number; camera: BoardCamera }>();
  const [placementPreview, setPlacementPreview] = useState<PlacementPreview>();
  const [placementNotice, setPlacementNotice] = useState<{ text: string; x: number; y: number; time: number; camera: BoardCamera }>();
  const noticeFading = !!placementNotice && placementNotice.camera !== camera;
  const [roadHover, setRoadHover] = useState<{ edge: string; ownerId: string; x: number; y: number; camera: BoardCamera }>();

  useLayoutEffect(() => {
    const pieces = layer.current?.querySelectorAll<HTMLElement>("[data-board-piece]");
    if (!pieces) return;

    const keys = new Set<string>();
    const before = previous.current;
    const livePlacement = connected && before?.connected && !snapshot.gameStarted;
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const piece of pieces) {
      const key = piece.dataset.boardPiece;
      if (!key) continue;
      keys.add(key);
      if (livePlacement && !before.keys.has(key)) {
        const kind = key.startsWith("road:") ? "road" : key.startsWith("city:") ? "city" : "settlement";
        if (reducedMotion) {
          pieceLanded(kind);
          continue;
        }
        animatePlacement(piece, () => pieceLanded(kind));
      }
    }
    previous.current = { keys, connected };
  }, [buildings, roads, connected, snapshot.gameStarted, pieceLanded]);

  const { vertices, edges } = useMemo(() => boardGraph(board), [board]);
  const hoveredRoad = roadHover?.camera === camera ? roadHover : undefined;
  const roadPath = useMemo(() => {
    const playerId = hoveredRoad?.ownerId ?? highlightedRoadOwner;
    if (!playerId) return new Set<string>();
    return new Set(playerLongestRoadPath(playerId, roads, buildings, edges, hoveredRoad?.edge));
  }, [hoveredRoad, highlightedRoadOwner, roads, edges, buildings]);
  const { scale, originX, originY } = getBoardView(board, width, height);
  const point = (vertex: Vertex) => {
    const { x, y } = latticePoint(vertex);
    return { x: originX + x * scale, y: originY + y * scale };
  };
  const color = (ownerId: string) => seatColor(snapshot.players.findIndex(({ id }) => id === ownerId));

  function roadStyle({ from, to }: BoardEdge): CSSProperties {
    const a = point(from);
    const b = point(to);
    return {
      left: (a.x + b.x) / 2, top: (a.y + b.y) / 2,
      width: Math.hypot(b.x - a.x, b.y - a.y) * 0.94,
      transform: `translate(-50%, -50%) rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`,
    };
  }

  function canPlacePiece(kind: BuildKind, target: string) {
    return connected && snapshot.allowedActions.build === true && snapshot.options[kind].includes(target);
  }

  const kinds: BuildKind[] = selection ? [selection] : directBuild ? ["road", "settlement", "city"] : [];
  const preview = directBuild ? snapshot.buildPreview ?? snapshot.options : snapshot.options;
  const targets = kinds.flatMap((kind) => preview[kind].map((target) => ({ kind, target })));
  const previewed = connected && placementPreview?.revision === snapshot.revision && placementPreview.camera === camera &&
    targets.some(({ kind, target }) => kind === placementPreview.kind && target === placementPreview.target)
    ? placementPreview : undefined;
  const placement = previewed?.kind !== "road" ? previewed?.target : undefined;
  const touchPreviewActive = previewed?.touch === true;

  function showCost(kind: BuildKind, target: string, element: HTMLElement) {
    if (snapshot.setup) return;
    const anchor = { ...buildCostAnchor(kind, element),
      freeCheat: snapshot.freeBuildTargets?.[kind]?.includes(target) };
    setHover((current) => current?.revision === snapshot.revision && current.camera === camera &&
      current.anchor.kind === kind && current.anchor.x === anchor.x && current.anchor.y === anchor.y
      ? current : { anchor, revision: snapshot.revision, camera });
  }

  function clearPreview() {
    setHover(undefined);
    setPlacementPreview(undefined);
  }

  function placementProblem(kind: BuildKind, target: string) {
    if (snapshot.supply[kind] === 0) return `No ${kind}s left to build`;
    if (kind === "road") {
      if (roads.some(({ edge }) => edge === target)) return "There’s already a road here";
      if (!preview.road.includes(target)) return snapshot.setup
        ? "Place the road next to your new settlement" : "Connect the road to your network";
    } else {
      const building = buildings.find(({ vertex }) => vertex === target);
      if (kind === "city" && (building?.ownerId !== snapshot.yourId || building.kind !== "settlement")) {
        return "Build a city on one of your settlements";
      }
      if (kind === "settlement") {
        if (building) return "There’s already a building here";
        const tooClose = [...edges.values()].some(({ from, to }) =>
          (from.id === target && buildings.some(({ vertex }) => vertex === to.id)) ||
          (to.id === target && buildings.some(({ vertex }) => vertex === from.id)));
        if (tooClose) return "Too close to another building";
      }
    }
    return `You can’t build a ${kind} here`;
  }

  useEffect(() => {
    if (!placementNotice) return;
    const timer = window.setTimeout(() => setPlacementNotice(undefined), noticeFading ? 150 : 1800);
    return () => window.clearTimeout(timer);
  }, [placementNotice, noticeFading]);

  useEffect(() => {
    const overlay = layer.current;
    const viewport = overlay?.closest(".board-viewport");
    if (!overlay || !viewport || !connected || !kinds.length) return;

    function explainMiss(event: Event) {
      if (!(event instanceof MouseEvent) || event.defaultPrevented ||
          !(event.target instanceof Element) || event.target.closest("button")) return;
      const bounds = layer.current?.getBoundingClientRect();
      if (!bounds) return;
      const zoom = bounds.width / width;
      if (!zoom) return;
      const x = event.clientX;
      const y = event.clientY;
      const distance = (vertex: Vertex) => {
        const spot = point(vertex);
        return Math.hypot(x - bounds.left - spot.x * zoom, y - bounds.top - spot.y * zoom);
      };
      let nearest: { kind: BuildKind; target: string; distance: number } | undefined;
      for (const kind of kinds) {
        const spots = kind === "road" ? [...edges.values()].map(({ id, from, to }) =>
          ({ id, x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })) : vertices.values();
        for (const spot of spots) {
          if (!selection && kind !== "road") {
            const ownSettlement = buildings.some(({ vertex, ownerId, kind }) =>
              vertex === spot.id && ownerId === snapshot.yourId && kind === "settlement");
            if ((kind === "city") !== ownSettlement) continue;
          }
          const gap = distance(spot);
          if (!nearest || gap < nearest.distance) nearest = { kind, target: spot.id, distance: gap };
        }
      }
      const touch = event instanceof PointerEvent && event.pointerType === "touch";
      const reach = touch ? Math.max(22, Math.min(34, scale * zoom * 0.4)) : Math.max(12, Math.min(28, scale * zoom * 0.3));
      if (nearest && nearest.distance <= reach &&
          !canPlacePiece(nearest.kind, nearest.target)) {
        setPlacementNotice({ text: placementProblem(nearest.kind, nearest.target), x, y, time: performance.now(), camera });
      }
    }

    function startTouch(event: Event) {
      if (!(event instanceof PointerEvent) || event.pointerType !== "touch") return;
      emptyTouch.current = event.isPrimary && event.target instanceof Element && !event.target.closest("button")
        ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
    }

    function cancelTouch() {
      emptyTouch.current = undefined;
    }

    function moveTouch(event: Event) {
      const start = emptyTouch.current;
      if (event instanceof PointerEvent && start?.id === event.pointerId &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelTouch();
    }

    function finishTouch(event: Event) {
      const start = emptyTouch.current;
      if (!(event instanceof PointerEvent) || start?.id !== event.pointerId) return;
      cancelTouch();
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 8) {
        lastEmptyTouch.current = { x: event.clientX, y: event.clientY, time: performance.now() };
        explainMiss(event);
      }
    }

    function explainClick(event: Event) {
      if (event instanceof PointerEvent && event.pointerType === "touch") return;
      const touch = lastEmptyTouch.current;
      // Some mobile WebViews follow pointerup with a plain MouseEvent click.
      if (event instanceof MouseEvent && touch && performance.now() - touch.time < 500 &&
          Math.hypot(event.clientX - touch.x, event.clientY - touch.y) <= 8) return;
      explainMiss(event);
    }

    viewport.addEventListener("click", explainClick);
    viewport.addEventListener("pointerdown", startTouch);
    viewport.addEventListener("pointermove", moveTouch);
    viewport.addEventListener("pointerup", finishTouch);
    viewport.addEventListener("pointercancel", cancelTouch);
    return () => {
      viewport.removeEventListener("click", explainClick);
      viewport.removeEventListener("pointerdown", startTouch);
      viewport.removeEventListener("pointermove", moveTouch);
      viewport.removeEventListener("pointerup", finishTouch);
      viewport.removeEventListener("pointercancel", cancelTouch);
    };
  });

  useEffect(() => {
    if (!touchPreviewActive) return;
    function dismissOutside(event: PointerEvent) {
      const target = event.target instanceof Element ? event.target.closest("[data-build-target]") : null;
      if (target && layer.current?.contains(target)) return;
      setHover(undefined);
      setPlacementPreview(undefined);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [touchPreviewActive]);

  const pulseTotal = pulseRoll?.roll?.total;
  const robberTile = snapshot.robber === undefined ? startingRobberTile(board) : snapshot.robber;

  return (
    <div className="board-pieces" ref={layer}
      style={{ insetBlockStart: top, "--board-hex-radius": `${scale}px` } as CSSProperties}>
      {board.tiles.map((tile) => {
        const { x, y } = hexCenter(tile);
        const id = `${tile.q},${tile.r}`;
        const left = originX + x * scale;
        const top = originY + y * scale;
        const rolled = !hideProductionShade && !tile.fogged && snapshot.rollDeadline === undefined &&
          tile.productionNumber !== undefined && tile.productionNumber === snapshot.roll?.total;
        return <span key={id} className="board-tile-anchor" data-board-tile={id} aria-hidden="true"
          style={{ left, top }}>
          {tile.productionNumber !== undefined && <span className="board-production-shade"
            data-visible={rolled || undefined} style={{ width: scale * 1.89 }} />}
          {tile.productionNumber !== undefined && !tile.fogged && samePosition(tile, robberTile) && (
            <span className="board-robber-shade" style={{ width: scale * 1.89 }} />
          )}
          {placement && tileVertices(tile).some(({ id }) => id === placement) && (
            <span className="board-placement-shade" style={{ width: scale * 1.89 }} />
          )}
        </span>;
      })}
      {pulseRoll && pulseTotal !== undefined && pulseRoll.board.tiles.filter((tile) =>
        tileMatchesRoll(tile, pulseTotal, pulseRoll.robber)).map((tile) => {
        const { x, y } = hexCenter(tile);
        const key = `${pulseRoll.turn}:${tile.q},${tile.r}`;
        const left = originX + x * scale;
        const top = originY + y * scale;
        return <span key={`pulse:${key}`} className="board-tile-anchor" aria-hidden="true" style={{ left, top }}>
          <span className="board-roll-pulse" style={{ left: 0, top: 0, width: scale * 1.86 }} />
          <span className="board-roll-token" />
        </span>;
      })}
      {roads.map(({ edge, ownerId }) => {
        const segment = edges.get(edge);
        const key = `road:${edge}`;
        const owner = snapshot.players.find(({ id }) => id === ownerId);
        const showRoute = (element: HTMLElement) => {
          const bounds = element.getBoundingClientRect();
          setRoadHover({ edge, ownerId, x: bounds.left + bounds.width / 2, y: bounds.bottom, camera });
        };
        return segment && <span key={key} data-board-piece={key} className="board-road"
          data-route-highlight={roadPath.has(edge) || undefined}
          aria-label={`${owner?.name ?? "Player"}'s road`} tabIndex={0}
          onPointerEnter={(event) => { if (event.pointerType !== "touch") showRoute(event.currentTarget); }}
          onPointerLeave={() => setRoadHover(undefined)}
          onPointerDown={() => setRoadHover(undefined)}
          onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) showRoute(event.currentTarget); }}
          onBlur={() => setRoadHover(undefined)}
          style={{ ...roadStyle(segment), color: color(ownerId), "--road-thickness": `${scale * 0.12}px` } as CSSProperties} />;
      })}
      {hoveredRoad && roadPath.size > 0 && createPortal(
        <div className="info-tooltip road-route-tooltip" aria-hidden="true"
          style={{ left: `clamp(4.5rem, ${hoveredRoad.x}px, calc(100vw - 4.5rem))`, top: hoveredRoad.y + 7 }}>
          <strong>{roadPath.size} {roadPath.size === 1 ? "road" : "roads"}</strong>
          <span>Connected route</span>
        </div>, document.body)}
      {buildings.map(({ vertex, ownerId, kind }) => {
        const spot = vertices.get(vertex);
        if (!spot) return null;
        const { x, y } = point(spot);
        const owner = snapshot.players.find(({ id }) => id === ownerId);
        const key = `${kind}:${vertex}`;
        return (
          <span key={key} data-board-piece={key} className="board-building" role="img"
            aria-label={`${owner?.name ?? "Player"}'s ${kind}`}
            style={{ left: x, top: y, width: scale * (kind === "city" ? 0.53 : 0.44), color: color(ownerId) }}>
            <BuildingIcon kind={kind} />
          </span>
        );
      })}
      {targets.map(({ kind, target }) => {
        const edge = kind === "road" ? edges.get(target) : undefined;
        const vertex = vertices.get(target);
        if (!edge && !vertex) return null;
        const location = edge ? roadStyle(edge) : undefined;
        const spot = vertex && point(vertex);
        const style = { left: location?.left ?? spot?.x, top: location?.top ?? spot?.y };
        const placeable = canPlacePiece(kind, target);
        const freePlacement = placeable && snapshot.freeBuildTargets?.[kind]?.includes(target);
        const key = `${kind}:${target}`;
        const isPreviewed = previewed?.target === target && previewed.kind === kind;
        function trackPointer(event: React.PointerEvent<HTMLButtonElement>) {
          if (event.pointerType === "touch" || coarsePointer.matches) return;
          const element = event.currentTarget;
          const bounds = element.getBoundingClientRect();
          const radius = bounds.width / 2;
          const distance = Math.hypot(event.clientX - bounds.left - bounds.width / 2,
            event.clientY - bounds.top - bounds.height / 2);
          if (distance <= radius) {
            if (!isPreviewed || touchPreviewActive) previewPlacement();
            showCost(kind, target, element);
          } else {
            clearPreview();
          }
        }
        function previewPlacement() {
          setPlacementPreview({ kind, target, revision: snapshot.revision, camera });
        }
        return <button key={key} type="button"
          className={`board-target${edge ? " board-target--road" : ""}${selection ? "" : " board-target--direct"}`}
          data-build-target={key} data-preview={isPreviewed || undefined} data-free-placement={freePlacement || undefined}
          style={style} aria-label={`Place ${kind} at ${target}${freePlacement ? " for free" : ""}`} aria-disabled={!placeable || undefined}
          onClick={(event) => {
            const input = placementInput.current;
            placementInput.current = undefined;
            const touch = input === "touch" ||
              ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch") ||
              (input !== "keyboard" && event.detail > 0 && coarsePointer.matches);
            const button = touch ? closestBuildButton(event.currentTarget, event.clientX, event.clientY) : event.currentTarget;
            const picked = button === event.currentTarget ? { kind, target } :
              targets.find((option) => `${option.kind}:${option.target}` === button.dataset.buildTarget);
            if (!picked) return;
            const confirmed = previewed?.touch && previewed.kind === picked.kind && previewed.target === picked.target;
            const canPlace = canPlacePiece(picked.kind, picked.target);
            const previewOnly = snapshot.buildPreview?.[picked.kind].includes(picked.target) &&
              !snapshot.options[picked.kind].includes(picked.target);
            if (!canPlace && previewOnly) {
              setPlacementNotice(undefined);
              setPlacementPreview({ ...picked, revision: snapshot.revision, camera, touch: touch ? true : undefined });
              showCost(picked.kind, picked.target, button);
              return;
            }
            if (!canPlace) {
              const rect = button.getBoundingClientRect();
              clearPreview();
              setPlacementNotice({ text: placementProblem(picked.kind, picked.target),
                x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, time: performance.now(), camera });
              return;
            }
            if (touch && !snapshot.setup && !confirmed && !selection) {
              setPlacementPreview({ ...picked, revision: snapshot.revision, camera, touch: true });
              showCost(picked.kind, picked.target, button);
              return;
            }
            clearPreview();
            setPlacementNotice(undefined);
            selectTarget(picked.kind, picked.target);
          }}
          onPointerEnter={trackPointer}
          onPointerMove={trackPointer}
          onPointerDown={(event) => {
            placementInput.current = event.pointerType === "touch" || coarsePointer.matches ? "touch" : "pointer";
          }}
          onTouchStart={() => { placementInput.current = "touch"; }}
          onPointerCancel={clearPreview}
          onPointerLeave={(event) => { if (event.pointerType !== "touch" && !coarsePointer.matches) clearPreview(); }}
          onKeyDown={() => { placementInput.current = "keyboard"; }}
          onFocus={(event) => {
            if (placementInput.current === "touch" || !event.currentTarget.matches(":focus-visible")) return;
            previewPlacement();
            showCost(kind, target, event.currentTarget);
          }}
          onBlur={() => { if (!touchPreviewActive) clearPreview(); }}>
          <span className="board-target-ring" aria-hidden="true" />
        </button>;
      })}
      {hover && previewed && hover.revision === snapshot.revision && hover.camera === camera &&
        <BuildCost anchor={hover.anchor} snapshot={snapshot} />}
      {createPortal(<div role="status" className="board-placement-status" data-fading={noticeFading || undefined}>
        {placementNotice && <span key={placementNotice.time}
          style={{
            left: `clamp(var(--placement-notice-edge), ${placementNotice.x}px, calc(100vw - var(--placement-notice-edge)))`,
            top: placementNotice.y,
          }}
          data-below={placementNotice.y < 100 || undefined}>
          {placementNotice.text}
        </span>}
      </div>, document.body)}
      {moveRobber && snapshot.robberStep?.type === "move" && snapshot.robberStep.targets.map((target) => {
        const tile = board.tiles.find((tile) => samePosition(tile, target));
        if (!tile) return null;
        const { x, y } = hexCenter(tile);
        const name = terrains[tile.terrain].label;
        return <button key={`robber:${tile.q},${tile.r}`} type="button" className="board-target board-target--robber"
          style={{ left: originX + x * scale, top: originY + y * scale, width: scale, height: scale }}
          aria-label={`Move robber to ${name} tile at ${tile.q}, ${tile.r}`}
          onClick={() => moveRobber(target)}>
          <span className="board-target-ring" aria-hidden="true" />
        </button>;
      })}
    </div>
  );
});
