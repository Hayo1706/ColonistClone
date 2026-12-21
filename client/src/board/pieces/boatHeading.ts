import type { BoardEdge } from "../../../../shared/boardGraph";
import { latticePoint } from "../rendering/hexGeometry";

// Boats are drawn facing twelve ways, 30° apart. A heading is a screen angle: 0 points right, 90 down.
export function boatHeading(degrees: number) {
  return ((Math.round(degrees / 30) * 30) % 360 + 360) % 360;
}

// A ship lies along its sea side. Unless it has sailed, its bow points right, or up on an upright side.
export function sideHeading({ from, to }: BoardEdge, reverse = false) {
  const a = latticePoint(from);
  const b = latticePoint(to);
  let degrees = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  const cos = Math.cos(degrees * Math.PI / 180);
  if (cos < -0.01 || (Math.abs(cos) <= 0.01 && degrees > 0)) degrees += 180;
  return boatHeading(degrees + (reverse ? 180 : 0));
}
