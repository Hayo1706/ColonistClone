import type { costs } from "../../../../shared/match";

export type BuildCostAnchor = { kind: keyof typeof costs; x: number; y: number };

export function buildCostAnchor(kind: BuildCostAnchor["kind"], element: HTMLElement): BuildCostAnchor {
  const { left, width, top } = element.getBoundingClientRect();
  return { kind, x: left + width / 2, y: top };
}
