import type { costs } from "../../../../shared/match";

export type BuildCostAnchor = { kind: keyof typeof costs; x: number; y: number; below: boolean; freeCheat?: boolean };

export function buildCostAnchor(kind: BuildCostAnchor["kind"], element: HTMLElement): BuildCostAnchor {
  const { left, width, top, bottom } = element.getBoundingClientRect();
  const below = top < 64;
  return { kind, x: left + width / 2, y: below ? bottom : top, below };
}
