import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { samePosition, startingRobberTile, terrains, tileMatchesRoll, type Board, type BoardPosition } from "../../../../shared/board";
import { boardGraph, tileVertices, type BoardEdge, type Vertex } from "../../../../shared/boardGraph";
import type { BuildKind, MatchSnapshot, Road } from "../../../../shared/match";
import { getBoardView, layoutCamera, maxZoom, type BoardCamera } from "../rendering/drawBoard";
import { hexCenter, latticePoint } from "../rendering/hexGeometry";
import { seatColor } from "../../match/seatColors";
import { BoardPieceArt, type PieceDrawing } from "./BoardPieceArt";
import { animatePlacement } from "./animatePlacement";
import { BuildCost } from "../../players/build/BuildCost";
import { buildCostAnchor, type BuildCostAnchor } from "../../players/build/buildCostAnchor";
import { playerLongestRoadPath } from "../../../../shared/longestRoad";
import { isSeaPosition, neighborPositions, seaGeometry, tileEdges } from "../../../../shared/seafarers";
import { ShipIcon } from "./ShipIcon";
import { buildingImages, shipImages } from "./pieceImages";
import { boatHeading, sideHeading } from "./boatHeading";

export type PieceOverlay = {
  snapshot: MatchSnapshot;
  connected: boolean;
  selection?: BuildKind;
  pieceLanded: (kind: BuildKind) => void;
  pulseRoll?: MatchSnapshot;
  hideProductionShade?: boolean;
  directBuild?: boolean;
  // A road step that may also be sailed as a ship: offer both pieces without a picked one.
  routeChoice?: boolean;
  highlightedRoadOwner?: string;
  selectTarget: (kind: BuildKind, target: string) => void;
  moveRobber?: (tile: BoardPosition) => void;
  chooseVictim?: (playerId: string) => void;
  moveShip?: (from: string, to: string) => void;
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

const edgeMiddle = ({ from, to }: BoardEdge) => {
  const a = latticePoint(from);
  const b = latticePoint(to);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
const towards = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  boatHeading(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI);

// The tint is painted once into a small bitmap that the board's zoom transform scales like the
// canvas. A live blur filter would be redrawn at every zoom step, and past the browser's size limit for
// filters it is dropped, which darkens the whole board.
const deepOceanColor = "rgba(10, 52, 96, 0.32)";
const deepOceanResolution = 0.25;

function DeepOcean({ board, holes, width, height }: {
  board: Board; holes: { x: number; y: number }[]; width: number; height: number;
}) {
  const { scale, originX, originY } = getBoardView(board, width, height);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Reach well past the layer so zooming out or panning never shows its edge.
  const pad = Math.max(width, height);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const pixels = deepOceanResolution;
    context.canvas.width = Math.max(1, Math.round((width + pad * 2) * pixels));
    context.canvas.height = Math.max(1, Math.round((height + pad * 2) * pixels));
    context.setTransform(pixels, 0, 0, pixels, pad * pixels, pad * pixels);
    context.fillStyle = deepOceanColor;
    context.fillRect(-pad, -pad, width + pad * 2, height + pad * 2);
    // Overlapping radial fades merge into one smooth shoreline instead of tracing hex sides.
    // Board units put a hex's corners one unit from its centre.
    const radius = scale;
    context.globalCompositeOperation = "destination-out";
    for (const { x, y } of holes) {
      const cx = originX + x * scale;
      const cy = originY + y * scale;
      const fade = context.createRadialGradient(cx, cy, radius * 0.55, cx, cy, radius * 1.45);
      fade.addColorStop(0, "#000");
      fade.addColorStop(1, "rgba(0, 0, 0, 0)");
      context.fillStyle = fade;
      context.fillRect(cx - radius * 1.45, cy - radius * 1.45, radius * 2.9, radius * 2.9);
    }
    context.globalCompositeOperation = "source-over";
  }, [holes, width, height, pad, scale, originX, originY]);
  return <canvas ref={canvas} className="board-deep-ocean" aria-hidden="true"
    style={{
    left: width / 2 - (width / 2 + pad) * maxZoom,
    top: height / 2 - (height / 2 + pad) * maxZoom,
    width: (width + pad * 2) * maxZoom,
    height: (height + pad * 2) * maxZoom,
  }} />;
}

export const BoardPieces = memo(function BoardPieces({ board, width, height, top, camera, drawing, snapshot, connected, selection, pieceLanded, pulseRoll, hideProductionShade, directBuild, routeChoice, highlightedRoadOwner, selectTarget, moveRobber, chooseVictim, moveShip }: PieceOverlay & {
  board: Board;
  width: number;
  height: number;
  top: number;
  camera: BoardCamera;
  drawing: PieceDrawing;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const previous = useRef<{ keys: Set<string>; connected: boolean }>();
  const placementInput = useRef<"touch" | "pointer" | "keyboard">();
  const emptyTouch = useRef<{ id: number; x: number; y: number }>();
  const lastEmptyTouch = useRef<{ x: number; y: number; time: number }>();
  const coarsePointer = useMemo(() => matchMedia("(hover: none) and (pointer: coarse)"), []);
  const { buildings, roads } = snapshot;
  const ships = useMemo(() => snapshot.ships ?? [], [snapshot.ships]);
  const [sailing, setSailing] = useState<string>();
  const [choice, setChoice] = useState<string>();
  const choiceClose = useRef<number>();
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
        const kind = key.startsWith("road:") ? "road" : key.startsWith("ship:") ? "ship"
          : key.startsWith("city:") ? "city" : key.startsWith("castle:") ? "castle" : "settlement";
        if (reducedMotion) {
          pieceLanded(kind);
          continue;
        }
        animatePlacement(piece, () => pieceLanded(kind));
      }
    }
    previous.current = { keys, connected };
  }, [buildings, roads, ships, connected, snapshot.gameStarted, pieceLanded]);

  const { vertices, edges } = useMemo(() => boardGraph(board), [board]);
  const { shipEdges, routeEdges } = useMemo(() => seaGeometry(board), [board]);
  // Each ship keeps the heading it got when it arrived. A built ship points away from the piece it was
  // built from; a ship that sailed faces the way it went. Later building nearby never turns it.
  const [shipFacing, setShipFacing] = useState<{ ships: readonly Road[]; headings: ReadonlyMap<string, number> }>(
    { ships: [], headings: new Map() });
  if (shipFacing.ships !== ships) {
    const headings = new Map<string, number>();
    const left = shipFacing.ships.filter(({ edge }) => !ships.some((ship) => ship.edge === edge));
    const ends = (edge: string) => edge.split("|");
    for (const ship of ships) {
      const kept = shipFacing.headings.get(ship.edge);
      if (kept !== undefined) {
        headings.set(ship.edge, kept);
        continue;
      }
      const side = shipEdges.get(ship.edge);
      if (!side) continue;
      const from = left.find(({ ownerId }) => ownerId === ship.ownerId);
      const before = from && shipEdges.get(from.edge);
      if (before) {
        // Lie along the new side, bow toward the way the ship travelled.
        const start = edgeMiddle(before);
        const end = edgeMiddle(side);
        const bow = sideHeading(side) * Math.PI / 180;
        const ahead = (end.x - start.x) * Math.cos(bow) + (end.y - start.y) * Math.sin(bow) >= 0;
        headings.set(ship.edge, sideHeading(side, !ahead));
        continue;
      }
      const touches = (vertex: string) =>
        buildings.some((building) => building.ownerId === ship.ownerId && building.vertex === vertex) ||
        [...roads, ...ships].some((piece) => piece !== ship && piece.ownerId === ship.ownerId && ends(piece.edge).includes(vertex));
      const fromBuilt = touches(side.from.id);
      const toBuilt = touches(side.to.id);
      headings.set(ship.edge, fromBuilt === toBuilt ? sideHeading(side)
        : fromBuilt ? towards(latticePoint(side.from), latticePoint(side.to))
          : towards(latticePoint(side.to), latticePoint(side.from)));
    }
    setShipFacing({ ships, headings });
  }
  const sideFor = (kind: BuildKind, target: string) =>
    kind === "ship" ? shipEdges.get(target) : kind === "road" ? edges.get(target) : undefined;
  const hoveredRoad = roadHover?.camera === camera ? roadHover : undefined;
  const roadPath = useMemo(() => {
    const playerId = hoveredRoad?.ownerId ?? highlightedRoadOwner;
    if (!playerId) return new Set<string>();
    return new Set(playerLongestRoadPath(playerId, roads, buildings, ships.length ? routeEdges : edges,
      hoveredRoad?.edge, ships));
  }, [hoveredRoad, highlightedRoadOwner, roads, ships, edges, routeEdges, buildings]);
  const { scale, originX, originY } = getBoardView(board, width, height, layoutCamera);
  const point = (vertex: Vertex) => {
    const { x, y } = latticePoint(vertex);
    return { x: originX + x * scale, y: originY + y * scale };
  };
  const color = (ownerId: string) => seatColor(snapshot.players.findIndex(({ id }) => id === ownerId));

  function roadStyle({ from, to }: BoardEdge): CSSProperties {
    const a = point(from);
    const b = point(to);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    return {
      left: (a.x + b.x) / 2, top: (a.y + b.y) / 2,
      width: Math.hypot(b.x - a.x, b.y - a.y) * 0.94,
      transform: `translate(-50%, -50%) rotate(${angle}rad)`,
      "--road-angle": `${angle}rad`,
    } as CSSProperties;
  }

  // Next to one building the ship slides toward the open corner; between two, or none, it sits mid-side.
  function shipPoint({ from, to }: BoardEdge) {
    const a = point(from);
    const b = point(to);
    const builtFrom = buildings.some(({ vertex }) => vertex === from.id);
    const builtTo = buildings.some(({ vertex }) => vertex === to.id);
    const shift = builtFrom === builtTo ? 0 : builtFrom ? 0.18 : -0.18;
    return { x: (a.x + b.x) / 2 + (b.x - a.x) * shift, y: (a.y + b.y) / 2 + (b.y - a.y) * shift };
  }

  // The pieces beside the robber or pirate that can be pressed to rob their owner.
  function victimPieces() {
    if (!chooseVictim || snapshot.robberStep?.type !== "victim") return [];
    const { tile, playerIds } = snapshot.robberStep;
    const canRob = ({ ownerId }: { ownerId: string }) => playerIds.includes(ownerId);
    const corners = tileVertices(tile);
    const pieces = buildings.filter(canRob).flatMap(({ vertex, ownerId, kind }) => {
      const corner = corners.find(({ id }) => id === vertex);
      return corner ? [{ key: vertex, ownerId, kind: kind as BuildKind, ...point(corner) }] : [];
    });
    if (!isSeaPosition(board, tile)) return pieces;
    const sides = tileEdges(tile);
    return [...pieces, ...ships.filter(canRob).flatMap(({ edge, ownerId }) => {
      const side = sides.find(({ id }) => id === edge);
      return side ? [{ key: edge, ownerId, kind: "ship" as const, ...shipPoint(side) }] : [];
    })];
  }

  function canPlacePiece(kind: BuildKind, target: string) {
    return connected && snapshot.allowedActions.build === true && !!snapshot.options[kind]?.includes(target);
  }

  const seafarers = snapshot.ships !== undefined;
  const kinds: BuildKind[] = selection ? [selection]
    : routeChoice ? ["road", ...seafarers ? ["ship" as const] : []]
    : directBuild ? ["road", ...seafarers ? ["ship" as const] : [], "settlement", "city", "castle"] : [];
  const preview = directBuild ? snapshot.buildPreview ?? snapshot.options : snapshot.options;
  // Without a selected piece, a side where both a road and a ship fit shows one spot that opens a small
  // Road / Ship menu above it. The picked ship stays picked across updates while it can still sail.
  const sailingFrom = connected && sailing && snapshot.allowedActions.moveShip && snapshot.shipMoves?.[sailing]
    ? sailing : undefined;
  // While a ship is picked to sail, only its destinations are offered.
  const targets = sailingFrom ? [] : kinds.flatMap((kind) => (preview[kind] ?? []).map((target) => ({ kind, target })));
  const splitSides = new Set(selection ? [] : (preview.ship ?? []).filter((target) => preview.road.includes(target)));
  const choiceOpen = connected && choice && splitSides.has(choice) ? choice : undefined;

  function openChoice(target: string) {
    window.clearTimeout(choiceClose.current);
    setChoice(target);
  }

  function closeChoice() {
    window.clearTimeout(choiceClose.current);
    setChoice(undefined);
    setHover(undefined);
    setPlacementPreview(undefined);
  }

  // A short delay lets the pointer cross the gap between the spot and its menu.
  function closeChoiceSoon() {
    window.clearTimeout(choiceClose.current);
    choiceClose.current = window.setTimeout(closeChoice, 120);
  }

  useEffect(() => {
    if (!choiceOpen) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Element && event.target.closest(".board-build-choice, .board-target--chooser")) return;
      setChoice(undefined);
    }
    // Pointing at any other piece or spot closes the menu at once.
    function leaveForAnother(event: PointerEvent) {
      if (!(event.target instanceof Element) || event.pointerType === "touch") return;
      if (event.target.closest(`.board-build-choice, [data-build-target="choice:${choiceOpen}"]`)) return;
      if (!event.target.closest(".board-pieces :is(button, .board-building, .board-ship, .board-road)")) return;
      window.clearTimeout(choiceClose.current);
      setChoice(undefined);
      setHover(undefined);
      setPlacementPreview(undefined);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("pointerover", leaveForAnother, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("pointerover", leaveForAnother, true);
    };
  }, [choiceOpen]);
  useEffect(() => () => window.clearTimeout(choiceClose.current), []);
  const previewed = connected && placementPreview?.revision === snapshot.revision && placementPreview.camera === camera &&
    targets.some(({ kind, target }) => kind === placementPreview.kind && target === placementPreview.target)
    ? placementPreview : undefined;
  const placement = previewed?.kind !== "road" && previewed?.kind !== "ship" ? previewed?.target : undefined;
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
    if (kind === "ship") {
      if (ships.some(({ edge }) => edge === target) || roads.some(({ edge }) => edge === target)) return "This side is taken";
      if (snapshot.pirate && tileEdges(snapshot.pirate).some(({ id }) => id === target)) return "The pirate blocks this side";
      return snapshot.setup ? "Place the ship next to your new settlement" : "Connect the ship to your settlement or ships";
    }
    if (kind === "road") {
      if (roads.some(({ edge }) => edge === target) || ships.some(({ edge }) => edge === target)) return "There’s already a road here";
      if (!preview.road.includes(target)) return snapshot.setup
        ? "Place the road next to your new settlement" : "Connect the road to your network";
    } else {
      const building = buildings.find(({ vertex }) => vertex === target);
      if (kind === "city" && (building?.ownerId !== snapshot.yourId || building.kind !== "settlement")) {
        return "Build a city on one of your settlements";
      }
      if (kind === "castle" && (building?.ownerId !== snapshot.yourId || building.kind !== "city")) {
        return "Build a castle on one of your cities";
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
        const sides = kind === "ship" ? shipEdges : kind === "road" ? edges : undefined;
        const spots = sides ? [...sides.values()].map(({ id, from, to }) =>
          ({ id, x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })) : vertices.values();
        for (const spot of spots) {
          if (!selection && kind !== "road" && kind !== "ship") {
            // Without a picked piece, a corner offers what fits what stands there: a city on a settlement,
            // a castle on a city, and a settlement on an empty corner.
            const own = buildings.find(({ vertex, ownerId }) => vertex === spot.id && ownerId === snapshot.yourId)?.kind;
            if (kind !== (own === "settlement" ? "city" : own === "city" && snapshot.yourCheat?.id === "tijssensCastle" ? "castle" : "settlement")) continue;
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

  // Open ocean away from the coast is tinted deep blue. Land, traders and the near sea fade out of
  // the tint through soft round holes. In Seafarers the near sea is where ships can sail. Other games
  // keep the ring of hexes around the land, plus any listed water.
  const { sea } = useMemo(() => seaGeometry(board), [board]);
  const deepOceanHoles = useMemo(() => {
    const near = new Map([...board.tiles, ...board.traders, ...sea].map((cell) => [`${cell.q},${cell.r}`, cell]));
    if (!seafarers) {
      for (const cell of [...board.tiles.flatMap(neighborPositions), ...board.water ?? [], ...board.boats ?? []]) {
        near.set(`${cell.q},${cell.r}`, cell);
      }
    }
    return [...near.values()].map(hexCenter);
  }, [seafarers, board, sea]);

  return (
    <div className="board-pieces" ref={layer}
      style={{ insetBlockStart: top }}>
      <DeepOcean board={board} holes={deepOceanHoles} width={width} height={height} />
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
          style={{ ...roadStyle(segment), color: color(ownerId), "--road-thickness": `${scale * 0.1}px` } as CSSProperties} />;
      })}
      {hoveredRoad && roadPath.size > 0 && createPortal(
        <div className="info-tooltip road-route-tooltip" aria-hidden="true"
          style={{ left: `clamp(4.5rem, ${hoveredRoad.x}px, calc(100vw - 4.5rem))`, top: hoveredRoad.y + 7 }}>
          <strong>{roadPath.size} {ships.length ? roadPath.size === 1 ? "piece" : "pieces"
            : roadPath.size === 1 ? "road" : "roads"}</strong>
          <span>Connected route</span>
        </div>, document.body)}
      {buildings.map(({ vertex, ownerId, kind }) => {
        const spot = vertices.get(vertex);
        if (!spot) return null;
        const { x, y } = point(spot);
        const owner = snapshot.players.find(({ id }) => id === ownerId);
        const key = `${kind}:${vertex}`;
        const islandBonus = snapshot.islandBonuses?.[vertex];
        const size = scale * (kind === "castle" ? 0.6 : kind === "city" ? 0.66 : 0.5);
        return (
          <span key={key} data-board-piece={key} className="board-building" role="img"
            aria-label={`${owner?.name ?? "Player"}'s ${kind}${islandBonus ? `, island bonus +${islandBonus}` : ""}`}
            style={{ left: x, top: y, width: size, color: color(ownerId) }}>
            <BoardPieceArt images={buildingImages[kind]} color={color(ownerId)} left={x - size / 2} top={y - size / 2}
              size={size} drawing={drawing} />
            {islandBonus ? <span className="board-island-bonus" aria-hidden="true"><span>+{islandBonus}</span></span> : null}
          </span>
        );
      })}
      {ships.map(({ edge, ownerId }) => {
        const side = shipEdges.get(edge);
        if (!side) return null;
        const { x, y } = shipPoint(side);
        const key = `ship:${edge}`;
        const owner = snapshot.players.find(({ id }) => id === ownerId);
        const size = scale * 0.62;
        const style = { left: x, top: y, width: size, color: color(ownerId) };
        const heading = shipFacing.headings.get(edge) ?? sideHeading(side);
        const canSail = !!moveShip && connected && ownerId === snapshot.yourId && !!snapshot.allowedActions.moveShip &&
          !!snapshot.shipMoves?.[edge];
        // The top matches the offset in ship-icon.css.
        const art = <BoardPieceArt images={shipImages(heading)} color={color(ownerId)} left={x - size / 2} top={y - size * 0.52}
          size={size} drawing={drawing} />;
        const label = `${owner?.name ?? "Player"}'s ship`;
        const routeHighlight = roadPath.has(edge) || undefined;
        if (!canSail) {
          return <span key={key} data-board-piece={key} className="board-ship" role="img" aria-label={label}
            data-route-highlight={routeHighlight} style={style}>{art}</span>;
        }
        return <button key={key} data-board-piece={key} type="button" className="board-ship"
          data-route-highlight={routeHighlight} data-sailing={sailingFrom === edge || undefined} style={style}
          aria-pressed={sailingFrom === edge} aria-label={`${label}. Choose a new side to sail it to`}
          onClick={() => setSailing(sailingFrom === edge ? undefined : edge)}>
          {art}
        </button>;
      })}
      {sailingFrom && moveShip && snapshot.shipMoves?.[sailingFrom]?.map((to) => {
        const side = shipEdges.get(to);
        if (!side) return null;
        return <button key={`sail:${to}`} type="button" className="board-target board-target--road" style={roadStyle(side)}
          aria-label={`Sail the ship to ${to}`}
          onClick={() => {
            setSailing(undefined);
            moveShip(sailingFrom, to);
          }}>
          <span className="board-target-ring" aria-hidden="true" />
        </button>;
      })}
      {targets.map(({ kind, target }) => {
        const edge = sideFor(kind, target);
        const vertex = vertices.get(target);
        if (!edge && !vertex) return null;
        const location = edge ? roadStyle(edge) : undefined;
        const spot = vertex && point(vertex);
        const style = { left: location?.left ?? spot?.x, top: location?.top ?? spot?.y };
        if (edge && splitSides.has(target)) {
          // One spot stands for both pieces. Its menu holds the road and ship choices.
          if (kind === "ship") return null;
          const open = choiceOpen === target;
          const mouse = (event: React.PointerEvent) => event.pointerType !== "touch" && !coarsePointer.matches;
          return <button key={`choice:${target}`} type="button"
            className={`board-target board-target--road${routeChoice ? "" : " board-target--direct"} board-target--chooser`}
            data-build-target={`choice:${target}`} data-preview={open || undefined} style={style}
            aria-label={`Choose a road or a ship at ${target}`} aria-haspopup="menu" aria-expanded={open}
            onPointerEnter={(event) => { if (mouse(event)) openChoice(target); }}
            onPointerLeave={(event) => { if (mouse(event)) closeChoiceSoon(); }}
            onClick={() => openChoice(target)}>
            <span className="board-target-ring" aria-hidden="true" />
          </button>;
        }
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
          className={`board-target${edge ? " board-target--road" : ""}${selection || routeChoice ? "" : " board-target--direct"}`}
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
              !snapshot.options[picked.kind]?.includes(picked.target);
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
      {choiceOpen && (() => {
        const side = edges.get(choiceOpen) ?? shipEdges.get(choiceOpen);
        if (!side) return null;
        const { left, top } = roadStyle(side);
        const mouse = (event: React.PointerEvent) => event.pointerType !== "touch" && !coarsePointer.matches;
        return <div className="board-build-choice" role="menu" style={{ left, top }}
          onPointerEnter={(event) => { if (mouse(event)) openChoice(choiceOpen); }}
          onPointerLeave={(event) => { if (mouse(event)) closeChoiceSoon(); }}>
          {(["road", "ship"] as const).map((kind) => {
            const placeable = canPlacePiece(kind, choiceOpen);
            const free = placeable && snapshot.freeBuildTargets?.[kind]?.includes(choiceOpen);
            const shown = previewed?.kind === kind && previewed.target === choiceOpen;
            function preview(element: HTMLElement, touch?: true) {
              setPlacementPreview({ kind, target: choiceOpen!, revision: snapshot.revision, camera, touch });
              showCost(kind, choiceOpen!, element);
            }
            return <button key={kind} type="button" role="menuitem" className="board-build-choice-option"
              data-build-target={`${kind}:${choiceOpen}`}
              data-preview={shown || undefined} data-free-placement={free || undefined} aria-disabled={!placeable || undefined}
              aria-label={`Build a ${kind}${free ? " for free" : ""}`} style={{ color: color(snapshot.yourId) }}
              onPointerEnter={(event) => { if (mouse(event)) preview(event.currentTarget); }}
              onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) preview(event.currentTarget); }}
              onClick={(event) => {
                const touch = coarsePointer.matches || ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch");
                // On touch the first tap shows the cost, and a second tap builds.
                if (touch && !(shown && previewed?.touch)) {
                  preview(event.currentTarget, true);
                  return;
                }
                if (!placeable) {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setPlacementNotice({ text: placementProblem(kind, choiceOpen), x: rect.left + rect.width / 2,
                    y: rect.top + rect.height / 2, time: performance.now(), camera });
                  return;
                }
                clearPreview();
                setChoice(undefined);
                setPlacementNotice(undefined);
                selectTarget(kind, choiceOpen);
              }}>
              {kind === "ship" ? <ShipIcon heading={0} />
                : <span className="board-road board-build-choice-road" />}
            </button>;
          })}
        </div>;
      })()}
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
        // Seafarers shares the robber's placement: a sea hex moves the pirate instead.
        const tile = board.tiles.find((tile) => samePosition(tile, target));
        const sea = !tile && isSeaPosition(board, target);
        if (!tile && !sea) return null;
        const { x, y } = hexCenter(target);
        const label = tile ? `Move robber to ${terrains[tile.terrain].label} tile at ${tile.q}, ${tile.r}`
          : `Move pirate to sea at ${target.q}, ${target.r}`;
        return <button key={`robber:${target.q},${target.r}`} type="button" className="board-target board-target--robber"
          data-pirate={sea || undefined}
          style={{ left: originX + x * scale, top: originY + y * scale, width: scale, height: scale }}
          aria-label={label}
          onClick={() => moveRobber(target)}>
          <span className="board-target-ring" aria-hidden="true" />
        </button>;
      })}
      {victimPieces().map(({ key, ownerId, kind, x, y }) => (
        <button key={`victim:${key}`} type="button" className="board-target board-target--victim"
          style={{ left: x, top: y }}
          aria-label={`Rob ${snapshot.players.find(({ id }) => id === ownerId)?.name ?? "player"} (${kind})`}
          onClick={() => chooseVictim?.(ownerId)}>
          <span className="board-target-ring" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
});
