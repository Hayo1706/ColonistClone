import { memo, useEffect, useState } from "react";
import { HexBoard } from "../board/HexBoard";
import { loadTileSprites } from "../board/rendering/tileArtwork";
import { showcaseSnapshot } from "./showcaseSnapshot";
import "./start.css";

const nothing = () => {};
const pieces = { snapshot: showcaseSnapshot, connected: false, pieceLanded: nothing, selectTarget: nothing };

/** The darkened showcase board behind the start screen and New Game. It is a picture: nothing on it reacts. */
export const StartBackdrop = memo(function StartBackdrop({ open }: { open: boolean }) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let active = true;
    // Fade the board in once its artwork is ready, instead of showing plain tiles first.
    void loadTileSprites().then(() => { if (active) setDrawn(true); });
    return () => { active = false; };
  }, []);
  return (
    <div className="start-backdrop" data-open={open || undefined} aria-hidden="true"
      ref={(element) => { if (element) element.inert = true; }}>
      <div className="start-backdrop-board board-panel" data-drawn={drawn || undefined}>
        <HexBoard board={showcaseSnapshot.board} pieces={pieces} />
      </div>
    </div>
  );
});
