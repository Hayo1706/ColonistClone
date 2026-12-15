import { useEffect, useRef } from "react";
import type { Board } from "../../../../shared/board";
import { boatVertices, tileVertices, type Vertex } from "../../../../shared/boardGraph";
import { BuildingIcon } from "../../board/pieces/BuildingIcon";
import { drawBoard, getBoardView, initialCamera } from "../../board/rendering/drawBoard";
import { latticePoint } from "../../board/rendering/hexGeometry";
import { loadTileSprites } from "../../board/rendering/tileArtwork";

const width = 320;
const height = 172;
const shore = { q: 0, r: 0 };
const port = { q: 1, r: 0, shore, side: 1, resource: "any" } as const;
const settlementBoard: Board = {
  tiles: [{ ...shore, terrain: "lumber", productionNumber: 8 }, { q: -1, r: 0, terrain: "grain", productionNumber: 5 }],
  traders: [],
};
const portBoard: Board = { ...settlementBoard, boats: [port] };
const portUpgrades = [{ q: port.q, r: port.r, rate: { give: 3, receive: 2 } }];

export function TutorialBoardExample({ kind }: { kind: "settlement" | "port" | "port-city" }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const isPort = kind !== "settlement";
  const upgraded = kind === "port-city";
  const board = isPort ? portBoard : settlementBoard;
  const { scale, originX, originY } = getBoardView(board, width, height);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    let active = true;
    function draw(sprites?: Awaited<ReturnType<typeof loadTileSprites>>) {
      if (!active || !context) return;
      context.setTransform(2, 0, 0, 2, 0, 0);
      context.clearRect(0, 0, width, height);
      drawBoard(context, board, width, height, sprites, initialCamera, true, true, upgraded ? portUpgrades : undefined);
    }
    draw();
    void loadTileSprites().then(draw);
    return () => { active = false; };
  }, [board, upgraded]);

  function point(vertex: Vertex) {
    const { x, y } = latticePoint(vertex);
    return { x: originX + x * scale, y: originY + y * scale };
  }

  function position(vertex: Vertex) {
    const { x, y } = point(vertex);
    return { left: `${100 * x / width}%`, top: `${100 * y / height}%` };
  }

  const [home, blocked, open] = tileVertices(shore);
  const path = [[home, blocked], [blocked, open]];
  return (
    <figure className="tutorial-example">
      <div className="tutorial-board" aria-hidden="true">
        <canvas ref={canvas} width={2 * width} height={2 * height} />
        {isPort ? (
          <span className="tutorial-board-piece" style={position(boatVertices(port)[0])}>
            <BuildingIcon kind={upgraded ? "city" : "settlement"} />
          </span>
        ) : <>
          {path.map(([from, to]) => {
            const a = point(from);
            const b = point(to);
            return <span key={from.id} className="tutorial-board-road" style={{
              left: `${50 * (a.x + b.x) / width}%`, top: `${50 * (a.y + b.y) / height}%`,
              width: `${100 * Math.hypot(b.x - a.x, b.y - a.y) / width}%`,
              transform: `translate(-50%, -50%) rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`,
            }} />;
          })}
          <span className="tutorial-board-piece" style={position(home)}><BuildingIcon kind="settlement" /></span>
          <span className="tutorial-board-marker tutorial-board-blocked" style={position(blocked)}>&times;</span>
          <span className="tutorial-board-marker tutorial-board-open" style={position(open)}>&#10003;</span>
        </>}
      </div>
      <figcaption>{isPort
        ? upgraded ? "The city upgrades this general port to a 3-for-2 rate."
          : "This settlement can trade at the general port's 3-for-1 rate."
        : "\u00d7 One edge away is too close. \u2713 Two edges away is legal here, with a connecting road."}</figcaption>
    </figure>
  );
}
