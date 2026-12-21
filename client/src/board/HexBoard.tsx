import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { diceCombinations, samePosition, startingRobberTile, terrains, type Board } from "../../../shared/board";
import { drawBoard, getBoardView, initialCamera, type BoardCamera } from "./rendering/drawBoard";
import { loadTileSprites, type TileSprites } from "./rendering/tileArtwork";
import { BoardPieces, type PieceOverlay } from "./pieces/BoardPieces";
import { BoardRobber } from "./pieces/BoardRobber";
import { BoardFog } from "./BoardFog";
import { useBoardCamera } from "./useBoardCamera";
import { hexCenter } from "./rendering/hexGeometry";
import "./hex-board.css";

export function HexBoard({ board, rolledNumber, pieces, robberLanded, openTrade }: {
  board: Board;
  rolledNumber?: number;
  pieces?: PieceOverlay;
  robberLanded?: () => void;
  openTrade?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, frameHeight: 0, frameTop: 0, pixelRatio: 1 });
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
  const { width, frameHeight, frameTop, pixelRatio } = size;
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
    return {
      width: (right - left) * drawingZoom,
      height: (bottom - top) * drawingZoom,
      left,
      top,
    };
  }, [boardView, drawingZoom, width, frameHeight, frameTop]);
  const portUpgrades = pieces?.snapshot.portUpgrades;
  const robber = pieces?.snapshot.robber;
  const describedRobber = useMemo(() => robber === undefined ? startingRobberTile(board) : robber, [board, robber]);
  const robberTile = board.tiles.find((tile) => samePosition(tile, describedRobber));

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const frame = frameRef.current;
    if (!viewport || !frame) return;
    const measure = () => {
      const { width, height, top } = viewport.getBoundingClientRect();
      const frameBounds = frame.getBoundingClientRect();
      const frameHeight = frameBounds.height;
      const frameTop = frameBounds.top - top;
      const pixelRatio = window.devicePixelRatio || 1;
      setSize((previous) =>
        previous.width === width && previous.height === height && previous.frameHeight === frameHeight
          && previous.frameTop === frameTop && previous.pixelRatio === pixelRatio
          ? previous : { width, height, frameHeight, frameTop, pixelRatio });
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
    const { width: canvasWidth, height: canvasHeight, left, top } = canvasBounds;
    const resolution = Math.min(pixelRatio, 8192 / Math.max(canvasWidth, canvasHeight),
      Math.sqrt(16_000_000 / (canvasWidth * canvasHeight)));
    const pixelsWide = Math.max(1, Math.round(canvasWidth * resolution));
    const pixelsHigh = Math.max(1, Math.round(canvasHeight * resolution));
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
  }, [board, canvasBounds, drawingCamera, drawingZoom, fontReady, frameHeight, frameTop, pixelRatio, portUpgrades, sprites, width]);

  // Panning and zooming only change the scene transform. Keep its contents and the screen reader
  // description out of those renders so each frame does as little work as possible.
  const sceneContent = useMemo(() => <>
    <canvas ref={canvasRef} className="hex-board" style={{
      ...canvasBounds,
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
    {pieces && canvasBounds && (
      <BoardPieces {...pieces} board={board} width={width} height={frameHeight}
        top={frameTop} camera={piecesCamera} />
    )}
  </>, [board, boardView, canvasBounds, drawingZoom, frameHeight, frameTop, openTrade, pieces,
    piecesCamera, robberLanded, robberTile, width]);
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

  return (
    <>
      <div ref={viewportRef} className="board-viewport" data-panning={panning}
        data-wheel-zooming={wheelZooming || undefined} tabIndex={0} role="group"
        aria-label="Pan and zoom board" {...events}>
        <div className="board-scene" style={{
          "--board-zoom": zoom,
          transformOrigin: `50% ${frameTop + frameHeight / 2}px`,
          transform: `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`,
        } as CSSProperties}>
          {sceneContent}
        </div>
      </div>
      <div className="board-frame" ref={frameRef} />
      {description}
    </>
  );
}
