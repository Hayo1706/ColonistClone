import type { Building } from "../../../../shared/match";
import castleShading from "./art/castle-shading.png";
import castleShape from "./art/castle-shape.png";
import cityShading from "./art/city-shading.png";
import cityShape from "./art/city-shape.png";
import settlementShading from "./art/settlement-shading.png";
import settlementShape from "./art/settlement-shape.png";
import { boatHeading } from "./boatHeading";

export type PieceImages = { shape: string; shading: string };

export const buildingImages: Record<Building["kind"], PieceImages> = {
  settlement: { shape: settlementShape, shading: settlementShading },
  city: { shape: cityShape, shading: cityShading },
  castle: { shape: castleShape, shading: castleShading },
};

// One image pair for each way the boat can face.
const art = import.meta.glob<string>("./art/boats/*.png", { eager: true, query: "?url", import: "default" });
const image = (name: string) => art[`./art/boats/${name}.png`];

export function shipImages(heading: number, pirate = false) {
  const facing = String(boatHeading(heading)).padStart(3, "0");
  return { shape: image(`ship-${facing}-shape`), shading: image(`${pirate ? "pirate" : "ship"}-${facing}-shading`) };
}
