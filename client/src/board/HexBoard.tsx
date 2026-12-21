import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { diceCombinations, samePosition, startingRobberTile, terrains, type Board } from "../../../shared/board";
import { drawBoard, getBoardView, initialCamera, type BoardCamera } from "./rendering/drawBoard";
import { loadTileSprites, type TileSprites } from "./rendering/tileArtwork";
import { BoardPieces, type PieceOverlay } from "./pieces/BoardPieces";
import { BoardRobber } from "./pieces/BoardRobber";
import { ShipIcon } from "./pieces/ShipIcon";
import { BoardFog } from "./BoardFog";
import { useBoardCamera } from "./useBoardCamera";
import { hexCenter } from "./rendering/hexGeometry";
import "./hex-board.css";

// Matches the wave tile size in hex-board.css.
const waveTile = { width: 300, height: 230 };

function wrapWave(offset: number, period: number) {
  return offset - Math.round(offset / period) * period;
}

export function HexBoard({ board, rolledNumber, pieces, robberLanded, openTrade }: {
  board: Board;
  rolledNumber?: number;
  pieces?: PieceOverlay;
  robberLanded?: () => void;
  openTrade?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, frameHeight: 0, frameTop: 0, pixelRatio: 1,
    viewportLeft: 0, viewportTop: 0 });
  const [sprites, setSprites] = useState<TileSprites>({});
  const [fontReady, setFontReady] = useState(false);
  const { camera, drawingZoom, panning, wheelZooming, viewportRef, frameRef, events } = useBoardCamera(board);
  const { zoom, panX, panY } = camera;
  // Only the canvas changes resolution when zoom settles. Overlays stay in base board coordinates.
  const drawingCamera = useMemo(() => ({ zoom: drawingZoom, panX: 0, panY: 0 }), [drawingZoom]);
  // The pieces sit in base board coordinates and only use the camera to drop stale previews.
  // Hold one camera for the whole gesture so they don't re-render on every pointer or wheel event.
  const gestureCamera = useRef<BoardCamera>();
  if (panning || wheelZooming) gestureCamera.current ??= camera;
  else gestureCamera.current = undefined;
  const piecesCamera = gestureCamera.current ?? camera;
  const { width, frameHeight, frameTop, pixelRatio, viewportLeft, viewportTop } = size;
  const boardView = useMemo(() => width > 0 && frameHeight > 0
    ? getBoardView(board, width, frameHeight) : undefined,
  [board, width, frameHeight]);
  const canvasBounds = useMemo(() => {
    if (!boardView) return;
    // Keep the canvas box on whole pixels. The browser snaps a fractional box before the zoom
    // transforms apply, so the error grows with the zoom: the tiles drift against the pieces
    // and jump back when the drawing zoom settles.
    const left = Math.floor((width - boardView.boardWidth) / 2);
    const top = Math.floor(frameTop + (frameHeight - boardView.boardHeight) / 2);
    const right = Math.ceil((width + boardView.boardWidth) / 2);
    const bottom = Math.ceil(frameTop + (frameHeight + boardView.boardHeight) / 2);
    const boxWidth = (right - left) * drawingZoom;
    const boxHeight = (bottom - top) * drawingZoom;
    // Cap the backing store at 16k pixels a side and 32 million pixels (128 MB) in all.
    const resolution = Math.min(pixelRatio, 16_384 / Math.max(boxWidth, boxHeight),
      Math.sqrt(32_000_000 / (boxWidth * boxHeight)));
    const pixelsWide = Math.max(1, Math.round(boxWidth * resolution));
    const pixelsHigh = Math.max(1, Math.round(boxHeight * resolution));
    // Size the box to whole backing pixels. Otherwise a fractional display scale such as 125%
    // stretches the whole drawing by a fraction of a pixel and softens every edge.
    return {
      width: pixelsWide / resolution,
      height: pixelsHigh / resolution,
      left,
      top,
      pixelsWide,
      pixelsHigh,
    };
  }, [boardView, drawingZoom, pixelRatio, width, frameHeight, frameTop]);
  const portUpgrades = pieces?.snapshot.portUpgrades;
  const robber = pieces?.snapshot.robber;
  const describedRobber = useMemo(() => robber === undefined ? startingRobberTile(board) : robber, [board, robber]);
  const robberTile = board.tiles.find((tile) => samePosition(tile, describedRobber));
  const pirate = pieces?.snapshot.pirate ?? undefined;
  // The pirate ship turns to face the sea hex it sails to.
  const [pirateCourse, setPirateCourse] = useState({ at: pirate, heading: 0 });
  if (pirate && pirateCourse.at && !samePosition(pirate, pirateCourse.at)) {
    const from = hexCenter(pirateCourse.at);
    const to = hexCenter(pirate);
    setPirateCourse({ at: pirate, heading: Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI });
  } else if (pirate !== pirateCourse.at && (!pirate || !pirateCourse.at)) {
    setPirateCourse({ at: pirate, heading: pirateCourse.heading });
  }

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const frame = frameRef.current;
    if (!viewport || !frame) return;
    const measure = () => {
      const { width, height, top, left } = viewport.getBoundingClientRect();
      const frameBounds = frame.getBoundingClientRect();
      const frameHeight = frameBounds.height;
      const frameTop = frameBounds.top - top;
      const pixelRatio = window.devicePixelRatio || 1;
      setSize((previous) =>
        previous.width === width && previous.height === height && previous.frameHeight === frameHeight
          && previous.frameTop === frameTop && previous.pixelRatio === pixelRatio
          && previous.viewportLeft === left && previous.viewportTop === top
          ? previous : { width, height, frameHeight, frameTop, pixelRatio, viewportLeft: left, viewportTop: top });
    };

    const resize = new ResizeObserver(measure);
    resize.observe(viewport);
    resize.observe(frame);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [frameRef, viewportRef]);

  useEffect(() => {
    let active = true;
    void loadTileSprites().then((loaded) => {
      if (active) setSprites(loaded);
    });
    void document.fonts.load('1em "Luckiest Guy"', "0123456789").then(() => {
      if (active) setFontReady(true);
    }, () => {
      // The canvas already uses a fallback while the font is unavailable.
    });

    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !canvasBounds) return;
    const { width: canvasWidth, height: canvasHeight, left, top, pixelsWide, pixelsHigh } = canvasBounds;
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    context.setTransform(canvas.width / canvasWidth, 0, 0, canvas.height / canvasHeight, 0, 0);
    context.imageSmoothingQuality = "high";
    context.clearRect(0, 0, canvasWidth, canvasHeight);
    context.save();
    // The CSS scale shrinks the box back from its top left corner onto base board coordinates.
    context.translate((width / 2 - left) * drawingZoom - width / 2,
      (frameHeight / 2 + frameTop - top) * drawingZoom - frameHeight / 2);
    drawBoard(context, board, width, frameHeight, sprites, drawingCamera, true, false, portUpgrades);
    context.restore();
  }, [board, canvasBounds, drawingCamera, drawingZoom, fontReady, frameHeight, frameTop, portUpgrades, sprites, width]);

  // Panning and zooming only change the scene transform. Keep its contents and the screen reader
  // description out of those renders so each frame does as little work as possible.
  const sceneContent = useMemo(() => <>
    <canvas ref={canvasRef} className="hex-board" style={{
      width: canvasBounds?.width, height: canvasBounds?.height, left: canvasBounds?.left, top: canvasBounds?.top,
      transformOrigin: "0 0",
      transform: `scale(${1 / drawingZoom})`,
    }} aria-hidden="true" />
    {openTrade && boardView && board.boats?.map((boat) => {
      const { x, y } = hexCenter(boat);
      return <button key={`${boat.q},${boat.r}`} type="button" className="board-trade-boat"
        aria-label={boat.resource === "any" ? "Trade at general port" : `Trade at ${terrains[boat.resource].label} port`}
        style={{ left: boardView.originX + x * boardView.scale,
          top: frameTop + boardView.originY + y * boardView.scale, width: 0.8 * boardView.scale }}
        onClick={openTrade} />;
    })}
    {boardView && board.tiles.map((tile) => (
      <BoardFog key={`${pieces?.snapshot.settings.mapId ?? ""}:${tile.q},${tile.r}`}
        tile={tile} scale={boardView.scale} originX={boardView.originX} originY={frameTop + boardView.originY} />
    ))}
    {robberTile && canvasBounds && (
      <BoardRobber board={board} tile={robberTile} width={width} height={frameHeight}
        top={frameTop} camera={initialCamera} animate={!!pieces && pieces.connected && !pieces.snapshot.setup}
        onMoveEnd={robberLanded} />
    )}
    {pirate && canvasBounds && (
      <BoardRobber board={board} tile={pirate} width={width} height={frameHeight} top={frameTop}
        camera={initialCamera} animate={!!pieces?.connected} onMoveEnd={robberLanded}
        className="board-robber board-pirate" size={0.62}><ShipIcon pirate heading={pirateCourse.heading} /></BoardRobber>
    )}
    {pieces && canvasBounds && (
      <BoardPieces {...pieces} board={board} width={width} height={frameHeight}
        top={frameTop} camera={piecesCamera} />
    )}
  </>, [board, boardView, canvasBounds, drawingZoom, frameHeight, frameTop, openTrade, pieces,
    piecesCamera, pirate, pirateCourse.heading, robberLanded, robberTile, width]);
  const description = useMemo(() => (
    <ul className="board-description" aria-label="Board tiles and traders">
      {board.tiles.map(({ q, r, terrain, productionNumber, fogged }) => fogged
        ? <li key={`${q},${r}`}>Unexplored tile</li>
        : (
        <li key={`${q},${r}`}>
          {terrains[terrain].label}
          {productionNumber !== undefined &&
            `, number ${productionNumber}, ${diceCombinations(productionNumber)} out of 36 possible dice rolls`}
          {productionNumber !== undefined && productionNumber === rolledNumber && ", matches the roll"}
          {samePosition({ q, r }, describedRobber) && ", robber is here"}
        </li>
      ))}
      {board.traders.map(({ q, r }) => (
        <li key={`${q},${r}`}>Trader</li>
      ))}
      {board.boats?.map(({ q, r, resource }) => {
        const upgrade = portUpgrades?.find((port) => port.q === q && port.r === r);
        const target = resource === "any" ? "any resource" : terrains[resource].label;
        const original = resource === "any" ? "3 to 1" : "2 to 1";
        const rate = upgrade ? `${upgrade.rate.give} to ${upgrade.rate.receive}` : original;
        return <li key={`boat:${q},${r}`}>{upgrade ? "Your upgraded port" : "Trade boat"}, {rate} for {target}</li>;
      })}
    </ul>
  ), [board, describedRobber, portUpgrades, rolledNumber]);

  // Land the canvas on whole device pixels so the browser shows the drawing without resampling it.
  // Panning moves in fractions of a pixel at display scales such as 125%, and the zoom origin can
  // sit on a half pixel.
  let snapX = 0;
  let snapY = 0;
  if (canvasBounds) {
    const snap = (value: number) => Math.round(value * pixelRatio) / pixelRatio - value;
    snapX = snap(viewportLeft + width / 2 + (canvasBounds.left - width / 2) * zoom + panX);
    const originY = frameTop + frameHeight / 2;
    snapY = snap(viewportTop + originY + (canvasBounds.top - originY) * zoom + panY);
  }

  return (
    <>
      <div ref={viewportRef} className="board-viewport" data-panning={panning}
        data-wheel-zooming={wheelZooming || undefined} tabIndex={0} role="group"
        aria-label="Pan and zoom board" {...events}>
        {/* The waves move with the board while panning but keep their size when zooming, which
            keeps the layer small. Shifting them by whole tiles changes nothing on screen. */}
        <div className="board-sea-waves" aria-hidden="true" style={{
          transform: `translate3d(${wrapWave(panX, waveTile.width)}px, ${wrapWave(panY, waveTile.height)}px, 0)`,
        }} />
        <div className="board-scene" style={{
          "--board-zoom": zoom,
          transformOrigin: `50% ${frameTop + frameHeight / 2}px`,
          transform: `translate3d(${panX + snapX}px, ${panY + snapY}px, 0) scale(${zoom})`,
        } as CSSProperties}>
          {sceneContent}
        </div>
      </div>
      <div className="board-frame" ref={frameRef} />
      {description}
    </>
  );
}
