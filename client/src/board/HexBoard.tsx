import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { diceCombinations, samePosition, startingRobberTile, terrains, type Board } from "../../../shared/board";
import { getBoardView, layoutCamera, maxZoom, type BoardCamera } from "./rendering/drawBoard";
import { loadTileSprites, type TileSprites } from "./rendering/tileArtwork";
import { BoardPieces, type PieceOverlay } from "./pieces/BoardPieces";
import { BoardRobber } from "./pieces/BoardRobber";
import { ShipIcon } from "./pieces/ShipIcon";
import { BoardFog } from "./BoardFog";
import { BoardCanvas } from "./BoardCanvas";
import { getCanvasBounds } from "./canvasBounds";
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
  const [size, setSize] = useState({ width: 0, frameHeight: 0, frameTop: 0, frameLeft: 0, pixelRatio: 1,
    viewportLeft: 0, viewportTop: 0 });
  const [sprites, setSprites] = useState<TileSprites>({});
  const [fontReady, setFontReady] = useState(false);
  const { camera, settledZoom, panning, zooming, viewportRef, frameRef, events } = useBoardCamera(board);
  const { zoom, panX, panY } = camera;
  const sceneScale = zoom / maxZoom;
  // The pieces only use this camera to drop stale previews.
  // Hold one camera for the whole gesture so they don't re-render on every pointer or wheel event.
  const gestureCamera = useRef<BoardCamera>();
  if (panning || zooming) gestureCamera.current ??= camera;
  else gestureCamera.current = undefined;
  const piecesCamera = gestureCamera.current ?? camera;
  // The width of the frame, which can leave room at the sides. The scene starts at its left edge.
  const { width, frameHeight, frameTop, frameLeft, pixelRatio, viewportLeft, viewportTop } = size;
  const boardView = useMemo(() => width > 0 && frameHeight > 0
    ? getBoardView(board, width, frameHeight, layoutCamera) : undefined, [board, width, frameHeight]);
  const frame = useMemo(() => width > 0 && frameHeight > 0
    ? { width, frameHeight, frameTop, pixelRatio } : undefined, [width, frameHeight, frameTop, pixelRatio]);
  const canvasBounds = useMemo(() => frame && getCanvasBounds(board, frame), [board, frame]);
  const pieceDrawing = useMemo(() => canvasBounds && {
    pixelRatio, left: canvasBounds.left, top: canvasBounds.top - frameTop,
  }, [canvasBounds, pixelRatio, frameTop]);
  const seafarers = pieces?.snapshot.ships !== undefined;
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
      const { top, left } = viewport.getBoundingClientRect();
      const frameBounds = frame.getBoundingClientRect();
      const { width, height: frameHeight } = frameBounds;
      const frameLeft = frameBounds.left - left;
      const frameTop = frameBounds.top - top;
      const pixelRatio = window.devicePixelRatio || 1;
      setSize((previous) =>
        previous.width === width && previous.frameHeight === frameHeight && previous.frameLeft === frameLeft
          && previous.frameTop === frameTop && previous.pixelRatio === pixelRatio
          && previous.viewportLeft === left && previous.viewportTop === top
          ? previous : { width, frameHeight, frameTop, frameLeft, pixelRatio, viewportLeft: left, viewportTop: top });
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

  // Panning and zooming only change the scene transform. Keep its contents and the screen reader
  // description out of those renders so each frame does as little work as possible.
  const sceneContent = useMemo(() => <>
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
        top={frameTop} animate={!!pieces && pieces.connected && !pieces.snapshot.setup}
        onMoveEnd={robberLanded} />
    )}
    {pirate && canvasBounds && (
      <BoardRobber board={board} tile={pirate} width={width} height={frameHeight} top={frameTop}
        animate={!!pieces?.connected} onMoveEnd={robberLanded}
        className="board-robber board-pirate" size={0.62}><ShipIcon pirate heading={pirateCourse.heading} /></BoardRobber>
    )}
    {pieces && pieceDrawing && (
      <BoardPieces {...pieces} board={board} width={width} height={frameHeight}
        top={frameTop} camera={piecesCamera} drawing={pieceDrawing} />
    )}
  </>, [board, boardView, canvasBounds, frameHeight, frameTop, openTrade, pieces,
    pieceDrawing, piecesCamera, pirate, pirateCourse.heading, robberLanded, robberTile, width]);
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
    snapX = snap(viewportLeft + frameLeft + width / 2 + (canvasBounds.left - width / 2) * sceneScale + panX);
    const originY = frameTop + frameHeight / 2;
    snapY = snap(viewportTop + originY + (canvasBounds.top - originY) * sceneScale + panY);
  }

  return (
    <>
      <div ref={viewportRef} className="board-viewport" data-panning={panning}
        data-zooming={zooming || undefined} tabIndex={0} role="group"
        aria-label="Pan and zoom board" {...events}>
        {/* The waves move with the board while panning but keep their size when zooming, which
            keeps the layer small. Shifting them by whole tiles changes nothing on screen. */}
        <div className="board-sea-waves" aria-hidden="true" style={{
          transform: `translate3d(${wrapWave(panX, waveTile.width)}px, ${wrapWave(panY, waveTile.height)}px, 0)`,
        }} />
        <div className="board-scene" style={{
          left: frameLeft,
          width,
          transformOrigin: `50% ${frameTop + frameHeight / 2}px`,
          transform: `translate3d(${panX + snapX}px, ${panY + snapY}px, 0) scale(${sceneScale})`,
          "--board-hex-radius": `${boardView?.scale ?? 0}px`,
          "--screen-px": `${maxZoom / settledZoom}px`,
        } as CSSProperties}>
          {frame && canvasBounds && <BoardCanvas board={board} frame={frame} bounds={canvasBounds} zoom={zoom}
            sprites={sprites} fontReady={fontReady} portUpgrades={portUpgrades} seafarers={seafarers} />}
          {sceneContent}
        </div>
      </div>
      <div className="board-frame" ref={frameRef} />
      {description}
    </>
  );
}
