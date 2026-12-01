import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { diceCombinations, samePosition, startingRobberTile, terrains, type Board } from "../../../shared/board";
import { drawBoard, getBoardView } from "./drawBoard";
import { loadTileSprites, type TileSprites } from "./tileArtwork";
import { BoardPieces, type PieceOverlay } from "./BoardPieces";
import { BoardRobber } from "./BoardRobber";
import { BoardFog } from "./BoardFog";
import { useBoardCamera } from "./useBoardCamera";

export function HexBoard({ board, rolledNumber, pieces, cameraControlsTarget }: {
  board: Board;
  rolledNumber?: number;
  pieces?: PieceOverlay;
  cameraControlsTarget: HTMLElement | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, frameHeight: 0, frameTop: 0, pixelRatio: 1 });
  const [sprites, setSprites] = useState<TileSprites>({});
  const [fontReady, setFontReady] = useState(false);
  const { camera, panning, viewportRef, frameRef, events, zoomBy, reset, canZoomIn, canZoomOut } = useBoardCamera(board);
  const { zoom, panX, panY } = camera;
  const drawingCamera = useMemo(() => ({ zoom, panX: 0, panY: 0 }), [zoom]);
  const { width, frameHeight, frameTop, pixelRatio } = size;
  const boardView = useMemo(() => width > 0 && frameHeight > 0
    ? getBoardView(board, width, frameHeight, drawingCamera) : undefined,
  [board, width, frameHeight, drawingCamera]);
  const canvasBounds = useMemo(() => {
    if (!boardView) return;
    const { boardWidth, boardHeight } = boardView;
    return {
      width: boardWidth,
      height: boardHeight,
      left: (width - boardWidth) / 2,
      top: frameTop + (frameHeight - boardHeight) / 2,
    };
  }, [boardView, width, frameHeight, frameTop]);
  const robber = pieces?.snapshot.robber;
  const describedRobber = robber === undefined ? startingRobberTile(board) : robber;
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
    context.translate(-left, frameTop - top);
    drawBoard(context, board, width, frameHeight, sprites, undefined, drawingCamera, true, false);
    context.restore();
  }, [board, canvasBounds, drawingCamera, fontReady, frameHeight, frameTop, pixelRatio, sprites, width]);

  const cameraControls = (
    <div className="board-camera-controls" role="group" aria-label="Board zoom">
      <button type="button" aria-label="Zoom out" disabled={!canZoomOut} onClick={() => zoomBy(0.8)}>−</button>
      <button type="button" aria-label="Zoom in" disabled={!canZoomIn} onClick={() => zoomBy(1.25)}>+</button>
      <button type="button" aria-label="Reset board view" onClick={reset}>Reset</button>
    </div>
  );

  return (
    <>
      <div ref={viewportRef} className="board-viewport" data-panning={panning} tabIndex={0} role="group"
        aria-label="Pan and zoom board" style={{ "--board-zoom": camera.zoom } as CSSProperties} {...events}>
        <div className="board-scene" style={{ transform: `translate3d(${panX}px, ${panY}px, 0)` }}>
          <canvas ref={canvasRef} className="hex-board" style={canvasBounds} aria-hidden="true" />
          {boardView && board.tiles.map((tile) => (
            <BoardFog key={`${pieces?.snapshot.settings.mapId ?? ""}:${tile.q},${tile.r}`}
              tile={tile} scale={boardView.scale} originX={boardView.originX} originY={frameTop + boardView.originY} />
          ))}
          {robberTile && canvasBounds && (
            <BoardRobber board={board} tile={robberTile} width={width} height={frameHeight}
              top={frameTop} camera={drawingCamera} animate={!!pieces && pieces.connected && !pieces.snapshot.setup} />
          )}
          {pieces && canvasBounds && (
            <BoardPieces {...pieces} board={board} width={width} height={frameHeight}
              top={frameTop} camera={drawingCamera} />
          )}
        </div>
      </div>
      <div className="board-frame" ref={frameRef} />
      {cameraControlsTarget ? createPortal(cameraControls, cameraControlsTarget) : cameraControls}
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
        {board.boats?.map(({ q, r, resource }) => (
          <li key={`boat:${q},${r}`}>
            {resource === "any" ? "Trade boat, 3 to 1 for any resource" : `Trade boat, 2 to 1 for ${terrains[resource].label}`}
          </li>
        ))}
      </ul>
    </>
  );
}
