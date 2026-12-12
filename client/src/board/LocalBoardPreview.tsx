import { useEffect, useState } from "react";
import type { Board } from "../../../shared/board";
import { HexBoard } from "./HexBoard";

export function LocalBoardPreview() {
  const [board, setBoard] = useState<Board>();

  useEffect(() => {
    const request = new AbortController();
    void fetch("/api/board", { signal: request.signal })
      .then(async (response) => {
        if (response.ok && !request.signal.aborted) {
          const preview: Board = await response.json();
          if (!request.signal.aborted) setBoard(preview);
        }
      })
      .catch(() => {
        // The match connection shows its own status if the local Worker is unavailable.
      });
    return () => request.abort();
  }, []);

  return (
    <section className="board-panel" aria-label="Local board preview">
      {board && <HexBoard board={board} cameraControlsTarget={null} />}
    </section>
  );
}
