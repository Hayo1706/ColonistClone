import { useEffect, useState } from "react";
import { resolveTerrain, type Board } from "../../../shared/board";
import { HexBoard } from "./HexBoard";
import "./hex-board.css";

type BoardState = { status: "loading" | "error" } | { status: "ready"; board: Board };

export function BoardPreview({ endpoint, cameraControlsTarget }: {
  endpoint: string;
  cameraControlsTarget: HTMLElement | null;
}) {
  const [state, setState] = useState<BoardState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function loadBoard() {
      const response = await fetch(endpoint, { signal });
      if (!response.ok) throw new Error(`Board request failed with HTTP ${response.status}`);
      const { tiles, traders = [] }: Board = await response.json();
      const board = {
        tiles: tiles.flatMap((tile) => {
          const terrain = resolveTerrain(tile.terrain);
          return terrain ? [{ ...tile, terrain }] : [];
        }),
        traders,
      };
      if (board.tiles.length === 0 && board.traders.length === 0) {
        throw new Error("The board is empty");
      }
      if (!signal.aborted) setState({ status: "ready", board });
    }

    void loadBoard().catch(() => {
      if (!signal.aborted) setState({ status: "error" });
    });

    return () => controller.abort();
  }, [endpoint, attempt]);

  return (
    <section className="board-panel" aria-label="Board preview">
      {state.status === "ready" && <HexBoard board={state.board} cameraControlsTarget={cameraControlsTarget} />}
      {state.status === "loading" && <p role="status">Loading board…</p>}
      {state.status === "error" && (
        <div className="board-error">
          <p role="alert">Could not load the board. Check that the game server is running.</p>
          <button type="button" onClick={() => {
            setState({ status: "loading" });
            setAttempt((previous) => previous + 1);
          }}>
            Try again
          </button>
        </div>
      )}
    </section>
  );
}
