import { resources, resourceTypes, type Resource } from "./board";

// Every kind of card that hands, trades, discards, thefts and the bank handle. Today these are the five
// resources. A mode with more cards adds them here. Terrain, port goods, gold and free resource choices
// keep using resourceTypes, so new cards never turn up there.
export const cardKinds = { ...resources } as const;
export type Card = keyof typeof cardKinds;
export const cardTypes = Object.keys(cardKinds) as Card[];

export function isResource(card: string): card is Resource {
  return resourceTypes.some((resource) => resource === card);
}
