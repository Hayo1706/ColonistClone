// One seeded random stream per match, saved with the match so a game can be replayed from its seed.
// The stream position is derived from the draw count, so the saved shape stays two numbers.
export type MatchRandom = { seed: number; draws: number; botDraws?: number };

export function createMatchRandom(seed = crypto.getRandomValues(new Uint32Array(1))[0]): MatchRandom {
  return { seed: seed >>> 0, draws: 0 };
}

// Mulberry32 at a given position of the stream.
function valueAt(seed: number, position: number) {
  let t = (seed + Math.imul(position + 1, 0x6d2b79f5)) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// Tests script outcomes through this. Matches always draw from their seed.
export const randomTesting: { source?: () => number } = {};

export function nextRandom(random: MatchRandom) {
  const value = randomTesting.source?.() ?? valueAt(random.seed, random.draws);
  random.draws += 1;
  return value;
}

// Playtest bots draw from their own position in the same seed, so planning a bot move on save
// never shifts the dice, decks, or board for the players.
export function nextBotRandom(random: MatchRandom) {
  const position = random.botDraws ?? 0;
  random.botDraws = position + 1;
  return randomTesting.source?.() ?? valueAt(random.seed ^ 0x9e3779b9, position);
}

export function randomInt(next: () => number, min: number, max: number) {
  return min + Math.floor(next() * (max - min + 1));
}

// Saved matches from before seeding start their stream on first use.
export function draw(state: { random?: MatchRandom }) {
  return nextRandom(state.random ??= createMatchRandom());
}

export function botDraw(state: { random?: MatchRandom }) {
  return nextBotRandom(state.random ??= createMatchRandom());
}
