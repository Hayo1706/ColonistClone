import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { samePosition, terrains, tileMatchesRoll, type Board, type BoardPosition } from "../../../../shared/board";
import { boardGraph, tileVertices, type BoardEdge, type Vertex } from "../../../../shared/boardGraph";
import type { BuildKind, MatchSnapshot } from "../../../../shared/match";
import { getBoardView, type BoardCamera } from "../rendering/drawBoard";
import { hexCenter, latticePoint } from "../rendering/hexGeometry";
import { seatColor } from "../../match/seatColors";
import { BuildingIcon } from "./BuildingIcon";
import { animatePlacement } from "./animatePlacement";
import { BuildCost } from "../../players/build/BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "../../players/build/buildCostAnchor";
import { canAffordMatchBuild } from "../../match/buildAffordability";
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
  const coarsePointer = useMemo(() => matchMedia("(hover: none) and (pointer: coarse)"), []);
  const { buildings, roads } = snapshot;
  const [hover, setHover] = useState<{ anchor: BuildCostAnchor; revision: number; camera: BoardCamera }>();
  const [placementPreview, setPlacementPreview] = useState<PlacementPreview>();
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
    return snapshot.options[kind].includes(target) && canAffordMatchBuild(snapshot, kind);
  }

  const kinds: BuildKind[] = selection ? [selection] : directBuild ? ["road", "settlement", "city"] : [];
  const preview = directBuild ? snapshot.buildPreview ?? snapshot.options : snapshot.options;
  const targets = kinds.flatMap((kind) => preview[kind].map((target) => ({ kind, target })));
  const previewed = connected && placementPreview?.revision === snapshot.revision && placementPreview.camera === camera &&
    targets.some(({ kind, target }) => kind === placementPreview.kind && target === placementPreview.target)
    ? placementPreview : undefined;
  const placement = previewed?.kind !== "road" ? previewed?.target : undefined;
  const touchPreviewActive = previewed?.touch === true;

  function showCost(kind: BuildKind, element: HTMLElement) {
    if (snapshot.setup) return;
    const anchor = buildCostAnchor(kind, element);
    setHover((current) => current?.revision === snapshot.revision && current.camera === camera &&
      current.anchor.kind === kind && current.anchor.x === anchor.x && current.anchor.y === anchor.y
      ? current : { anchor, revision: snapshot.revision, camera });
  }

  function clearPreview() {
    setHover(undefined);
    setPlacementPreview(undefined);
  }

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
          {placement && tileVertices(tile).some(({ id }) => id === placement) && (
            <span className="board-placement-shade" style={{ width: scale * 1.89 }} />
          )}
        </span>;
      })}
      {pulseRoll && pulseTotal !== undefined && pulseRoll.board.tiles.filter((tile) =>
        tileMatchesRoll(tile, pulseTotal, pulseRoll.robber)).map((tile) => {
        const { x, y } = hexCenter(tile);
        return <span key={`pulse:${pulseRoll.turn}:${tile.q},${tile.r}`} className="board-roll-pulse" aria-hidden="true"
          style={{ left: originX + x * scale, top: originY + y * scale, width: scale * 1.86 }} />;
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
        const affordable = canPlacePiece(kind, target);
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
            showCost(kind, element);
          } else {
            clearPreview();
          }
        }
        function previewPlacement() {
          setPlacementPreview({ kind, target, revision: snapshot.revision, camera });
        }
        return <button key={key} type="button"
          className={`board-target${edge ? " board-target--road" : ""}${selection ? "" : " board-target--direct"}`}
          data-build-target={key} data-preview={isPreviewed || undefined}
          style={style} aria-label={`Place ${kind} at ${target}`} aria-disabled={!affordable || undefined}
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
            if (touch && !snapshot.setup && !confirmed && (!selection || !canPlace)) {
              setPlacementPreview({ ...picked, revision: snapshot.revision, camera, touch: true });
              showCost(picked.kind, button);
              return;
            }
            if (canPlace) {
              clearPreview();
              selectTarget(picked.kind, picked.target);
            }
          }}
          onPointerEnter={trackPointer}
          onPointerMove={trackPointer}
          onPointerDown={(event) => {
            placementInput.current = event.pointerType === "touch" || coarsePointer.matches ? "touch" : "pointer";
            if (placementInput.current === "pointer") clearPreview();
          }}
          onTouchStart={() => { placementInput.current = "touch"; }}
          onPointerCancel={clearPreview}
          onPointerLeave={(event) => { if (event.pointerType !== "touch" && !coarsePointer.matches) clearPreview(); }}
          onKeyDown={() => { placementInput.current = "keyboard"; }}
          onFocus={(event) => {
            if (placementInput.current === "touch" || !event.currentTarget.matches(":focus-visible")) return;
            previewPlacement();
            showCost(kind, event.currentTarget);
          }}
          onBlur={() => { if (!touchPreviewActive) clearPreview(); }} />;
      })}
      {hover && previewed && hover.revision === snapshot.revision && hover.camera === camera &&
        <BuildCost anchor={hover.anchor} snapshot={snapshot} />}
      {moveRobber && snapshot.robberStep?.type === "move" && snapshot.robberStep.targets.map((target) => {
        const tile = board.tiles.find((tile) => samePosition(tile, target));
        if (!tile) return null;
        const { x, y } = hexCenter(tile);
        const name = terrains[tile.terrain].label;
        return <button key={`robber:${tile.q},${tile.r}`} type="button" className="board-target board-target--robber"
          style={{ left: originX + x * scale, top: originY + y * scale, width: scale, height: scale }}
          aria-label={`Move robber to ${name} tile at ${tile.q}, ${tile.r}`}
          onClick={() => moveRobber(target)} />;
      })}
    </div>
  );
});
