import type { CSSProperties } from "react";
import { shipImages } from "./pieceImages";
import "./building-icon.css";
import "./ship-icon.css";

// A ship in the owner's color. The pirate is the same boat in near-black with a skull on its sail.
export function ShipIcon({ pirate = false, heading = 0 }: { pirate?: boolean; heading?: number }) {
  const { shape, shading } = shipImages(heading, pirate);
  const style = { "--piece-shape": `url("${shape}")`, "--piece-shading": `url("${shading}")` } as CSSProperties;
  return <span className={`building-icon building-icon--ship${pirate ? " building-icon--pirate" : ""}`}
    style={style} aria-hidden="true" />;
}
