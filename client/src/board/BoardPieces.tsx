import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { samePosition, terrains, type Board, type BoardPosition } from "../../../shared/board";
import { boardGraph, tileVertices, type BoardEdge, type Vertex } from "../../../shared/boardGraph";
import type { BuildKind, MatchSnapshot } from "../../../shared/match";
import { getBoardView, type BoardCamera } from "./drawBoard";
import { hexCenter } from "./hexGeometry";
import { seatColor } from "../match/seatColors";
import { BuildingIcon } from "./BuildingIcon";
import { BuildCost } from "../players/BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "../players/buildCostAnchor";
import { longestRoadPath } from "../../../shared/longestRoad";

export type PieceOverlay = {
  snapshot: MatchSnapshot;
  connected: boolean;
  selection?: BuildKind;
  pieceLanded: (kind: BuildKind) => void;
  pulseRoll?: MatchSnapshot;
  directBuild?: boolean;
  highlightedRoadOwner?: string;
  selectTarget: (kind: BuildKind, target: string) => void;
  moveRobber?: (tile: BoardPosition) => void;
};

export const BoardPieces = memo(function BoardPieces({ board, width, height, top, camera, snapshot, connected, selection, pieceLanded, pulseRoll, directBuild, highlightedRoadOwner, selectTarget, moveRobber }: PieceOverlay & {
  board: Board;
  width: number;
  height: number;
  top: number;
  camera: BoardCamera;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const previous = useRef<{ keys: Set<string>; connected: boolean }>();
  const { buildings, roads } = snapshot;
  const [hover, setHover] = useState<{ anchor: BuildCostAnchor; revision: number; camera: BoardCamera }>();
  const [placementHover, setPlacementHover] = useState<{ target: string; revision: number; camera: BoardCamera }>();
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
        const restingTransform = piece.style.transform || "translate(-50%, -50%)";
        const placement = piece.animate([
          { transform: `translate3d(0, -144px, 0) ${restingTransform}` },
          { transform: `translate3d(0, 0, 0) ${restingTransform}` },
        ], { duration: 210, easing: "linear" });
        void placement.finished.then(() => {
          if (!piece.isConnected) return;
          pieceLanded(kind);
          piece.animate([
            { filter: "drop-shadow(0 0 3px currentColor) drop-shadow(0 0 1px #fff3cc)" },
            { filter: "drop-shadow(0 0 0 transparent)" },
          ], { duration: 360, easing: "ease-out" });
        }, () => undefined);
      }
    }
    previous.current = { keys, connected };
  }, [buildings, roads, connected, snapshot.gameStarted, pieceLanded]);

  const { vertices, edges } = useMemo(() => boardGraph(board), [board]);
  const hoveredRoad = roadHover?.camera === camera ? roadHover : undefined;
  const roadPath = useMemo(() => {
    const playerId = hoveredRoad?.ownerId ?? highlightedRoadOwner;
    if (!playerId) return new Set<string>();
    const playerRoads = roads.flatMap(({ ownerId, edge }) => {
      const segment = ownerId === playerId ? edges.get(edge) : undefined;
      return segment ? [segment] : [];
    });
    const blocked = new Set(buildings.filter(({ ownerId }) => ownerId !== playerId).map(({ vertex }) => vertex));
    return new Set(longestRoadPath(playerRoads, blocked, hoveredRoad?.edge));
  }, [hoveredRoad, highlightedRoadOwner, roads, edges, buildings]);
  const { scale, originX, originY } = getBoardView(board, width, height, camera);
  const point = ({ x, y }: Vertex) => ({
    x: originX + x * Math.sqrt(3) / 2 * scale,
    y: originY + y / 2 * scale,
  });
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

  const kinds: BuildKind[] = selection ? [selection] : directBuild ? ["road", "settlement", "city"] : [];
  const preview = directBuild ? snapshot.buildPreview ?? snapshot.options : snapshot.options;
  const targets = kinds.flatMap((kind) => preview[kind].map((target) => ({ kind, target })));
  const placement = placementHover?.revision === snapshot.revision && placementHover.camera === camera
    ? placementHover.target : undefined;
  return (
    <div className="board-pieces" ref={layer} style={{ insetBlockStart: top }}>
      {board.tiles.map((tile) => {
        const { x, y } = hexCenter(tile);
        const id = `${tile.q},${tile.r}`;
        const left = originX + x * scale;
        const top = originY + y * scale;
        const rolled = !tile.fogged && snapshot.rollDeadline === undefined &&
          tile.productionNumber !== undefined && tile.productionNumber === snapshot.roll?.total;
        return <span key={id} className="board-tile-anchor" data-board-tile={id} aria-hidden="true"
          style={{ left, top }}>
          {rolled && <span key={snapshot.roll?.turn} className="board-production-shade" style={{ width: scale * 1.89 }} />}
          {placement && tileVertices(tile).some(({ id }) => id === placement) && (
            <span className="board-placement-shade" style={{ width: scale * 1.89 }} />
          )}
        </span>;
      })}
      {pulseRoll?.roll && pulseRoll.board.tiles.filter((tile) => !tile.fogged && tile.productionNumber === pulseRoll.roll?.total &&
        !samePosition(tile, pulseRoll.robber)).map((tile) => {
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
          style={{ ...roadStyle(segment), color: color(ownerId) }} />;
      })}
      {hoveredRoad && roadPath.size > 0 && createPortal(
        <div className="scoreboard-points-tooltip road-route-tooltip" aria-hidden="true"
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
          <span key={key} data-board-piece={key} className={`board-building board-building--${kind}`} role="img"
            aria-label={`${owner?.name ?? "Player"}'s ${kind}`} style={{ left: x, top: y, color: color(ownerId) }}>
            <BuildingIcon kind={kind} />
          </span>
        );
      })}
      {targets.map(({ kind, target }) => {
        const edge = kind === "road" ? edges.get(target) : undefined;
        const vertex = vertices.get(target);
        if (!edge && !vertex) return null;
        const location = vertex && point(vertex);
        const style = edge ? roadStyle(edge) : { left: location?.x, top: location?.y };
        const affordable = snapshot.options[kind].includes(target);
        const show = (element: HTMLElement) => {
          if (snapshot.setup) return;
          const anchor = buildCostAnchor(kind, element);
          setHover((current) => current?.revision === snapshot.revision && current.camera === camera &&
            current.anchor.kind === kind && current.anchor.x === anchor.x && current.anchor.y === anchor.y
            ? current : { anchor, revision: snapshot.revision, camera });
        };
        function trackPointer(event: React.PointerEvent<HTMLButtonElement>) {
          if (event.pointerType === "touch") return;
          const element = event.currentTarget;
          const bounds = element.getBoundingClientRect();
          const ring = getComputedStyle(element, "::before");
          const radius = parseFloat(ring.width) * (parseFloat(ring.scale) || 1) / 2;
          const distance = Math.hypot(event.clientX - bounds.left - bounds.width / 2,
            event.clientY - bounds.top - bounds.height / 2);
          if (distance <= radius) show(element);
          else setHover(undefined);
        }
        function previewPlacement() {
          if (kind !== "road") setPlacementHover({ target, revision: snapshot.revision, camera });
        }
        function clearPreview() {
          setHover(undefined);
          setPlacementHover(undefined);
        }
        return <button key={`${kind}:${target}`} type="button"
          className={`board-target${edge ? " board-target--road" : ""}${selection ? "" : " board-target--direct"}`}
          style={style} aria-label={`Place ${kind} at ${target}`} aria-disabled={!affordable || undefined}
          onClick={() => { if (affordable) { clearPreview(); selectTarget(kind, target); } }}
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") previewPlacement();
            trackPointer(event);
          }}
          onPointerMove={trackPointer}
          onPointerDown={clearPreview}
          onPointerLeave={clearPreview}
          onFocus={(event) => {
            if (!event.currentTarget.matches(":focus-visible")) return;
            previewPlacement();
            show(event.currentTarget);
          }}
          onBlur={clearPreview} />;
      })}
      {hover && hover.revision === snapshot.revision && hover.camera === camera &&
        createPortal(<BuildCost anchor={hover.anchor} snapshot={snapshot} />, document.body)}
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
