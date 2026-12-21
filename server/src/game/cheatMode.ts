import { castleRounds, cheatIds, type CheatId, type CheatOffer } from "../../../shared/cheats";
import { isMatchBot, type BuildKind, type MatchSettings, type MatchSnapshot } from "../../../shared/match";
import type { Board, BoardTile, ProductionNumber } from "../../../shared/board";
import { setupSettlementTargets, setupTargetsWithRestrictions } from "./turn/setupSpace";
import { boardGraph, tileVertices, type BoardGraph } from "../../../shared/boardGraph";
import { setupPlacementCount, setupSeat, startOrResumeTurn, type MatchState } from "./turn/turns";
import type { BuildChoices } from "./building";
import type { CardEffects } from "./cardEffects";
import type { MatchPolicy } from "./matchPolicy";
import type { PlayerRules } from "./playerRules";
import type { MatchHooks, SetupRoadQuery } from "./matchHooks";
import { draw, randomInt as randomBetween } from "./random";

// uses counts spent placements of a cheat that allows more than one. used marks the cheat spent.
type SelectedCheat = CheatOffer & { used?: true; uses?: number };
// With separate offers, each player draws their own three choices into playerOffers and offers stays empty.
// extraSetupRoads counts the Road Survey roads still owed. Older saves mark one owed road with extraSetupRoad.
export type CheatState = {
  offers: CheatOffer[]; playerOffers?: Record<string, CheatOffer[]>; picks: Record<string, SelectedCheat>; deadline?: number;
  extraSetupRoads?: number; extraSetupRoad?: true;
};

const surveyRoads = 2;
const crowdedCornerUses = 2;

export function enabledCheats(settings: MatchSettings) {
  return settings.enabledCheats ?? cheatIds;
}

// Returns false when the board cannot support three enabled offers, and undefined outside Cheat Mode.
export function startCheatDraft(state: MatchState, now = Date.now()) {
  if (!state.settings.cheatMode) return;
  const pool = [...enabledCheats(state.settings)];
  if (pool.includes("quietCity")) {
    const { vertices, edges } = boardGraph(state.board);
    const fog = new Set(state.board.tiles.filter(tile => tile.fogged).flatMap(tile => tileVertices(tile).map(({ id }) => id)));
    const unsafe = highNumberVertices(state.board);
    const safe = [...vertices.keys()].filter(vertex => !fog.has(vertex) && !unsafe.has(vertex));
    if (!setupSettlementTargets(safe, vertices, edges.values(), state.seatCount * 2).length) {
      pool.splice(pool.indexOf("quietCity"), 1);
    }
  }
  if (pool.length < 3) return false;
  const randomInt = (min: number, max: number) => randomBetween(() => draw(state), min, max);
  const drawOffers = () => {
    const remaining = [...pool];
    const offers: CheatOffer[] = [];
    while (offers.length < 3 && remaining.length) {
      const [id] = remaining.splice(randomInt(0, remaining.length - 1), 1);
      const offer: CheatOffer = { id };
      if (id === "surpriseSettlement") offer.round = randomInt(2, 4);
      if (id === "surpriseCity") offer.round = randomInt(6, 8);
      if (id === "tijssensCastle") offer.round = randomInt(castleRounds.first, castleRounds.last);
      if (id === "deepPockets") offer.discardLimit = state.settings.maxCards + randomInt(4, 6);
      offers.push(offer);
    }
    return offers;
  };
  state.cheats = state.settings.separateCheatOffers
    ? { offers: [], playerOffers: Object.fromEntries(state.players.map(({ id }) => [id, drawOffers()])), picks: {} }
    : { offers: drawOffers(), picks: {} };
  state.cheats.deadline = now + draftDuration(state);
  for (const { id } of state.players) {
    const offers = cheatOffersFor(state, id);
    if (isMatchBot(id)) pickCheat(state, id, offers[randomInt(0, offers.length - 1)].id);
  }
  return true;
}

// The choices one player may pick from: their own draw with separate offers, otherwise the shared three.
export function cheatOffersFor(state: MatchState, playerId: string): CheatOffer[] {
  const draft = state.cheats;
  if (!draft) return [];
  return draft.playerOffers && Object.hasOwn(draft.playerOffers, playerId) ? draft.playerOffers[playerId] : draft.offers;
}

export function cheatFor(state: MatchState, playerId: string): SelectedCheat | undefined {
  return state.cheats && Object.hasOwn(state.cheats.picks, playerId) ? state.cheats.picks[playerId] : undefined;
}

export function waitingForCheats(state: MatchState) {
  return !!state.cheats && state.players.some(({ id }) => !cheatFor(state, id));
}

function draftDuration(state: MatchState) {
  return Math.max(30, state.settings.turnSeconds) * 1000;
}

export function ensureCheatDeadline(state: MatchState, now: number) {
  if (state.cheats && waitingForCheats(state)) state.cheats.deadline ??= now + draftDuration(state);
}

export function expireCheatDraft(state: MatchState, now: number) {
  const draft = state.cheats;
  if (!draft || !waitingForCheats(state) || draft.deadline === undefined || now < draft.deadline) return false;
  for (const { id } of state.players) {
    if (cheatFor(state, id)) continue;
    const offers = cheatOffersFor(state, id);
    pickCheat(state, id, offers[Math.floor(draw(state) * offers.length)].id);
  }
  state.revision += 1;
  return true;
}

export function pickCheat(state: MatchState, playerId: string, id: CheatId) {
  if (!state.cheats || !state.players.some(player => player.id === playerId) || cheatFor(state, playerId)) return false;
  const offer = cheatOffersFor(state, playerId).find(offer => offer.id === id);
  if (!offer) return false;
  state.cheats.picks = { ...state.cheats.picks, [playerId]: { ...offer } };
  return true;
}

export function applyCheatPick(policy: MatchPolicy, state: MatchState, playerId: string, id: CheatId, now: number, ready: boolean): false | CardEffects {
  if (now >= (state.cheats?.deadline ?? Infinity) || !pickCheat(state, playerId, id)) return false;
  state.revision += 1;
  if (ready) startOrResumeTurn(policy, state, now);
  return {};
}

function highNumberVertices(board: Board) {
  return new Set(board.tiles.filter(tile => tile.productionNumber === 6 || tile.productionNumber === 8)
    .flatMap(tile => tileVertices(tile).map(({ id }) => id)));
}

export function buildingSiteAllowed(board: Board, vertex: string) {
  return !board.tiles.some(tile => (tile.productionNumber === 6 || tile.productionNumber === 8) &&
    tileVertices(tile).some(point => point.id === vertex));
}

export function setupBuildingKind(state: MatchState, playerId: string): BuildKind {
  return state.setup && state.setup.index < state.seatCount && cheatFor(state, playerId)?.id === "quietCity"
    ? "city" : "settlement";
}

export function surveyRoadDue(state: MatchState, playerId: string) {
  return !!state.setup && state.setup.index >= state.seatCount && cheatFor(state, playerId)?.id === "roadSurvey";
}

// Later setup placements by Quiet City players, which need a site away from 6 and 8.
function restrictedSetupPlacements(state: MatchState, afterStep: number) {
  let restricted = 0;
  for (let step = afterStep + 1; step < setupPlacementCount(state); step += 1) {
    if (cheatFor(state, state.players[setupSeat(state, step)]?.id)?.id === "quietCity") restricted += 1;
  }
  return restricted;
}

// Whether this player's next setup settlement is the second one that Rising Numbers improves.
function risingNumbersDue(state: MatchState, playerId: string) {
  return !!state.setup && state.setup.index >= state.seatCount && cheatFor(state, playerId)?.id === "risingNumbers";
}

// Which sites stay away from 6 and 8 after this player settles at a candidate. Only a Rising Numbers
// second settlement changes the numbers.
function restrictedSiteCheck(state: MatchState, playerId: string) {
  if (!risingNumbersDue(state, playerId)) {
    const unsafe = highNumberVertices(state.board);
    return () => (site: string) => !unsafe.has(site);
  }
  return (candidate: string) => {
    const board = { ...state.board, tiles: state.board.tiles.map(tile => ({ ...tile })) };
    improveTileNumbers(board, candidate);
    const unsafe = highNumberVertices(board);
    return (site: string) => !unsafe.has(site);
  };
}

// Narrow the spaced setup targets for cheats. Keep room for later Quiet City placements when the board allows it.
// When no site away from 6 and 8 is left, the 6 and 8 restriction is lifted for this placement.
export function cheatSetupTargets(
  state: MatchState, rules: PlayerRules, graph: BoardGraph, candidates: string[], spaced: string[],
  freeRoadsAt: (vertex: string) => number,
) {
  if (!state.cheats || !state.setup) return spaced;
  const surveyed = surveyRoadDue(state, rules.playerId)
    ? spaced.filter(vertex => freeRoadsAt(vertex) >= 2)
    : spaced;
  const allowed = surveyed.filter(vertex => rules.canBuildAt(vertex));
  const remaining = setupPlacementCount(state) - state.setup.index - 1;
  const reserved = setupTargetsWithRestrictions(candidates, allowed, graph.vertices, graph.edges, remaining,
    restrictedSetupPlacements(state, state.setup.index), restrictedSiteCheck(state, rules.playerId));
  if (reserved.length) return reserved;
  if (allowed.length) return allowed;
  return surveyed.length ? surveyed : spaced;
}

// A Rising Numbers player improves the numbers around their second settlement.
export function applySetupSettlementCheat(state: MatchState, playerId: string, vertex: string) {
  if (cheatFor(state, playerId)?.id === "risingNumbers") improveTileNumbers(state.board, vertex);
}

// The number a tile would show once this player places their next setup settlement at the vertex.
export function settledTileNumber(state: MatchState, playerId: string, vertex: string, tile: BoardTile) {
  const value = tile.productionNumber;
  return value !== undefined && risingNumbersDue(state, playerId) && tileVertices(tile).some(point => point.id === vertex)
    ? improvedNumber(value) : value;
}

function owedSurveyRoads(state: MatchState) {
  return state.cheats?.extraSetupRoads ?? (state.cheats?.extraSetupRoad ? 1 : 0);
}

// After a setup road, Road Survey asks for its extra roads one at a time before setup moves on.
export function awaitSurveyRoad(state: MatchState, playerId: string) {
  const draft = state.cheats;
  if (!draft) return false;
  const owed = owedSurveyRoads(state);
  delete draft.extraSetupRoad;
  const remaining = owed ? owed - 1 : surveyRoadDue(state, playerId) ? surveyRoads : 0;
  if (remaining > 0) draft.extraSetupRoads = remaining;
  else delete draft.extraSetupRoads;
  return remaining > 0;
}

// Road Survey's extra road may also continue from one of the player's starting roads, unless
// another player's building sits on that end.
export function surveyRoadTargets(state: MatchState, { playerId, free, atSite }: SetupRoadQuery) {
  if (!owedSurveyRoads(state)) return atSite;
  const { edges } = boardGraph(state.board);
  const blocked = new Set(state.buildings.filter(({ ownerId }) => ownerId !== playerId).map(({ vertex }) => vertex));
  const ends = new Set<string>();
  for (const road of state.roads) {
    const edge = road.ownerId === playerId ? edges.get(road.edge) : undefined;
    for (const end of edge ? [edge.from.id, edge.to.id] : []) if (!blocked.has(end)) ends.add(end);
  }
  const targets = new Set(atSite);
  for (const { id, from, to } of free) if (ends.has(from.id) || ends.has(to.id)) targets.add(id);
  return [...targets];
}

export function markCheatUsed(state: MatchState, playerId: string) {
  const cheat = cheatFor(state, playerId);
  if (!cheat) return;
  cheat.uses = (cheat.uses ?? 0) + 1;
  if (cheat.id !== "crowdedCorner" || cheat.uses >= crowdedCornerUses) cheat.used = true;
}

export function completedRollRounds(state: MatchState) {
  // Standard turn order gives every seat exactly one roll per rotation.
  return state.setup ? 0 : Math.floor((state.roll?.turn ?? 0) / state.seatCount);
}

export function surpriseAvailable(state: MatchState, playerId: string, kind: BuildKind) {
  const cheat = cheatFor(state, playerId);
  const expected = kind === "city" ? "surpriseCity" : kind === "settlement" ? "surpriseSettlement" : undefined;
  return !!cheat && cheat.id === expected && !cheat.used && cheat.round !== undefined &&
    completedRollRounds(state) >= cheat.round;
}

// Tijssens' Castle may upgrade cities once its drawn round is complete, for the rest of the match.
export function castleUnlocked(state: MatchState, playerId: string) {
  const cheat = cheatFor(state, playerId);
  return cheat?.id === "tijssensCastle" && !state.setup && completedRollRounds(state) >= (cheat.round ?? castleRounds.first);
}

// Rising Numbers moves a number one step toward 7, which is always the more likely roll. 7 is skipped,
// so 6 and 8 stay as they are.
export function improvedNumber(value: ProductionNumber): ProductionNumber {
  return value < 6 ? (value + 1) as ProductionNumber : value > 8 ? (value - 1) as ProductionNumber : value;
}

export function improveTileNumbers(board: Board, vertex: string) {
  for (const tile of board.tiles) {
    const value = tile.productionNumber;
    if (value !== undefined && tileVertices(tile).some(point => point.id === vertex)) tile.productionNumber = improvedNumber(value);
  }
}

type CheatSnapshot = Pick<MatchSnapshot, "yourCheat" | "completedRollRounds" | "cheatReady" | "cheatDraft" | "freeBuildTargets">;

// What one player may see about cheats. Other players' picks stay hidden.
export function cheatSnapshotFor(state: MatchState, playerId: string, rules: PlayerRules, build: BuildChoices, canBuild: boolean): CheatSnapshot {
  if (!playerId || !state.cheats) return {};
  const cheat = cheatFor(state, playerId);
  const freeKind = cheat?.id === "surpriseCity" ? "city" : cheat?.id === "surpriseSettlement" ? "settlement" : undefined;
  const freeBuildTargets = freeKind && !cheat?.used
    ? build.options[freeKind].filter(vertex =>
      rules.freePlacement(freeKind, vertex, state.buildings.find(piece => piece.vertex === vertex)))
    : undefined;
  const { setup } = state;
  const surpriseUnlocked = !!freeKind && !setup && !state.winnerId && surpriseAvailable(state, playerId, freeKind);
  const cheatReady = surpriseUnlocked || canBuild && !!cheat && !cheat.used && (
    !!build.crowdedCornerTargets?.length ||
    (cheat.id === "quietCity" && !!setup && build.options.city.length > 0) ||
    (cheat.id === "roadSurvey" && !!setup && owedSurveyRoads(state) > 0 && build.options.road.length > 0) ||
    (risingNumbersDue(state, playerId) && build.options.settlement.length > 0) ||
    (cheat.id === "tijssensCastle" && build.options.castle.length > 0)
  );
  return {
    yourCheat: cheat,
    completedRollRounds: freeKind || cheat?.id === "tijssensCastle" ? completedRollRounds(state) : undefined,
    cheatReady: cheatReady || undefined,
    cheatDraft: waitingForCheats(state) ? {
      offers: cheatOffersFor(state, playerId),
      deadline: state.cheats.deadline,
      waiting: state.players.filter(({ id }) => !cheatFor(state, id)).length,
    } : undefined,
    freeBuildTargets: freeKind && freeBuildTargets?.length ? { [freeKind]: freeBuildTargets } : undefined,
  };
}

// Cheat Mode's changes to the default game, selected by the match policy.
export const cheatModeHooks: MatchHooks = {
  start: (state, now) => startCheatDraft(state, now) !== false,
  holdsPlay: waitingForCheats,
  heldActions: (state, playerId) => waitingForCheats(state) && !cheatFor(state, playerId) ? { chooseCheat: true } : {},
  applyAction: (policy, state, playerId, action, now, ready) =>
    action.type === "chooseCheat" ? applyCheatPick(policy, state, playerId, action.cheat, now, ready) : undefined,
  setupPiece: setupBuildingKind,
  setupSites: (state, { rules, graph, candidates, spaced, freeRoadsAt }) =>
    cheatSetupTargets(state, rules, graph, candidates, spaced, freeRoadsAt),
  setupRoadsClaimEnds: true,
  extraSetupRoadDue: state => owedSurveyRoads(state) > 0,
  setupRoads: surveyRoadTargets,
  afterSetupSettlement: applySetupSettlementCheat,
  settledNumber: settledTileNumber,
  afterSetupRoad: awaitSurveyRoad,
  spentPlacement: markCheatUsed,
  deadline: state => waitingForCheats(state) ? state.cheats?.deadline : undefined,
  expire(state, now) {
    ensureCheatDeadline(state, now);
    return expireCheatDraft(state, now);
  },
  prepareSave: ensureCheatDeadline,
  snapshot: cheatSnapshotFor,
};
