export const cheats = {
  quietCity: { name: "Quiet City", detail: "Start with a city in your first placement.", exception: "You can never build or upgrade next to a 6 or 8, except during setup when no other site is left." },
  surpriseSettlement: { name: "Surprise Settlement", detail: "Build one free settlement." },
  surpriseCity: { name: "Surprise City", detail: "Build one free city directly on a settlement site.", exception: "The site cannot touch a 6 or 8." },
  crowdedCorner: { name: "Crowded Corner", detail: "Twice after setup, build a settlement adjacent to one building.", exception: "Normal cost and road connection apply." },
  roadSurvey: { name: "Road Survey", detail: "Place two free extra roads during setup, next to your second settlement or one of your roads." },
  deepPockets: { name: "Deep Pockets", detail: "Raise your discard threshold to the listed number for the entire match." },
  developmentScout: { name: "Development Scout", detail: "Choose between two random development cards each time you buy one." },
  risingNumbers: { name: "Rising Numbers", detail: "Move each number around your second settlement one step closer to 7, so it rolls more often.", exception: "Skip 7, so 6 and 8 stay as they are." },
} as const;

export type CheatId = keyof typeof cheats;
export type CheatOffer = { id: CheatId; round?: number; discardLimit?: number };
export const cheatIds = Object.keys(cheats) as CheatId[];

export function cheatException(id: CheatId) {
  const cheat = cheats[id];
  return "exception" in cheat ? cheat.exception : undefined;
}

export function isCheatId(value: unknown): value is CheatId {
  return cheatIds.some(id => id === value);
}
