import type { CSSProperties } from "react";
import { boatHeading } from "./boatHeading";
import "./building-icon.css";
import "./ship-icon.css";

// One image pair for each way the boat can face.
const art = import.meta.glob<string>("./art/boats/*.png", { eager: true, query: "?url", import: "default" });
const image = (name: string) => `url("${art[`./art/boats/${name}.png`]}")`;

// A ship in the owner's color. The pirate is the same boat in near-black with a skull on its sail.
export function ShipIcon({ pirate = false, heading = 0 }: { pirate?: boolean; heading?: number }) {
  const facing = String(boatHeading(heading)).padStart(3, "0");
  const style = {
    "--piece-shape": image(`ship-${facing}-shape`),
    "--piece-shading": image(`${pirate ? "pirate" : "ship"}-${facing}-shading`),
  } as CSSProperties;
  return <span className={`building-icon building-icon--ship${pirate ? " building-icon--pirate" : ""}`}
    style={style} aria-hidden="true" />;
}
