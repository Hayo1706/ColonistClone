import type { BoardTile } from "../../../shared/board";
import type { BoardEdge, BoardGraph } from "../../../shared/boardGraph";
import type { BuildKind, MatchAction, MatchActionAvailability, MatchSnapshot } from "../../../shared/match";
import type { BuildChoices } from "./building";
import type { CardEffects } from "./cardEffects";
import type { MatchPolicy } from "./matchPolicy";
import type { PlayerRules } from "./playerRules";
import type { ModeChoiceHandler } from "./turn/modeChoices";
import type { RollStep } from "./turn/rollSteps";
import type { MatchState } from "./turn/turns";

export type SetupSiteQuery = {
  rules: PlayerRules;
  graph: BoardGraph;
  // Every open site, and the subset that still leaves room for the remaining setup placements.
  candidates: string[];
  spaced: string[];
  freeRoadsAt: (vertex: string) => number;
};

export type SetupRoadQuery = {
  playerId: string;
  // Every open edge, and the ones that touch the setup building just placed.
  free: BoardEdge[];
  atSite: string[];
};

// Points where optional modes change the default game. Features call these through the match policy
// instead of reading a mode's state. Each mode supplies only the hooks it needs, and combineHooks joins
// the hooks of every mode in the match.
export type MatchHooks = {
  // Runs once when a game is created. False when this board cannot support the mode.
  start(state: MatchState, now: number): boolean;
  // True while a step before play (such as a draft) holds every normal action.
  holdsPlay(state: MatchState): boolean;
  // Actions a player may take while play is held.
  heldActions(state: MatchState, playerId: string): MatchActionAvailability;
  // Applies an action the mode owns. Undefined when the action is not the mode's.
  applyAction(policy: MatchPolicy, state: MatchState, playerId: string, action: MatchAction, now: number, ready: boolean): false | CardEffects | undefined;

  // The piece the active player places next, given the one the game would use.
  setupPiece(state: MatchState, playerId: string, piece: BuildKind): BuildKind;
  // Narrows query.spaced.
  setupSites(state: MatchState, query: SetupSiteQuery): string[];
  // Whether the ends of other players' setup roads are closed to new setup buildings.
  setupRoadsClaimEnds: boolean;
  // Whether the active player owes another setup road before setup moves on.
  extraSetupRoadDue(state: MatchState): boolean;
  // Edges open to the active player's next setup road, starting from query.atSite.
  setupRoads(state: MatchState, query: SetupRoadQuery): string[];
  afterSetupSettlement(state: MatchState, playerId: string, vertex: string): void;
  // The number a tile would show after this player's next setup settlement at the vertex.
  settledNumber(state: MatchState, playerId: string, vertex: string, tile: BoardTile): BoardTile["productionNumber"];
  // After a setup road. True when the same player places another road first.
  afterSetupRoad(state: MatchState, playerId: string): boolean;
  // A build that used a one-time placement the mode granted.
  spentPlacement(state: MatchState, playerId: string): void;

  // The steps that resolve a roll, in order. A mode adds its own around the ones it receives.
  rollSteps(steps: readonly RollStep[]): readonly RollStep[];
  // The kinds of question the mode asks players, opened with openModeChoice.
  choices: Readonly<Record<string, ModeChoiceHandler>>;

  deadline(state: MatchState): number | undefined;
  // Settles the mode's own expired deadline. True when the state changed.
  expire(state: MatchState, now: number): boolean;
  prepareSave(state: MatchState, now: number): void;
  snapshot(state: MatchState, playerId: string, rules: PlayerRules, build: BuildChoices, canBuild: boolean): Partial<MatchSnapshot>;
};

export const defaultMatchHooks: MatchHooks = {
  start: () => true,
  holdsPlay: () => false,
  heldActions: () => ({}),
  applyAction: () => undefined,
  setupPiece: (_state, _playerId, piece) => piece,
  setupSites: (_state, { spaced }) => spaced,
  setupRoadsClaimEnds: false,
  extraSetupRoadDue: () => false,
  setupRoads: (_state, { atSite }) => atSite,
  afterSetupSettlement: () => {},
  settledNumber: (_state, _playerId, _vertex, tile) => tile.productionNumber,
  afterSetupRoad: () => false,
  spentPlacement: () => {},
  rollSteps: (steps) => steps,
  choices: {},
  deadline: () => undefined,
  expire: () => false,
  prepareSave: () => {},
  snapshot: () => ({}),
};

// Joins the hooks of the modes in a match. A hook that changes a value passes the result on to the next
// mode, a hook that only acts runs for every mode, and the first mode to claim an action handles it.
export function combineHooks(modes: readonly Partial<MatchHooks>[]): MatchHooks {
  if (!modes.length) return defaultMatchHooks;
  const all = modes.map((mode): MatchHooks => ({ ...defaultMatchHooks, ...mode }));
  const kinds = all.flatMap(({ choices }) => Object.keys(choices));
  if (new Set(kinds).size !== kinds.length) throw new Error("Two modes use the same kind of choice.");
  return {
    start: (state, now) => all.every((mode) => mode.start(state, now)),
    holdsPlay: (state) => all.some((mode) => mode.holdsPlay(state)),
    heldActions: (state, playerId) => Object.assign({}, ...all.map((mode) => mode.heldActions(state, playerId))),
    applyAction(...args) {
      for (const mode of all) {
        const effects = mode.applyAction(...args);
        if (effects !== undefined) return effects;
      }
    },
    setupPiece: (state, playerId, piece) => all.reduce((next, mode) => mode.setupPiece(state, playerId, next), piece),
    setupSites: (state, query) => all.reduce((spaced, mode) => mode.setupSites(state, { ...query, spaced }), query.spaced),
    setupRoadsClaimEnds: all.some((mode) => mode.setupRoadsClaimEnds),
    extraSetupRoadDue: (state) => all.some((mode) => mode.extraSetupRoadDue(state)),
    setupRoads: (state, query) => all.reduce((atSite, mode) => mode.setupRoads(state, { ...query, atSite }), query.atSite),
    afterSetupSettlement: (...args) => all.forEach((mode) => mode.afterSetupSettlement(...args)),
    settledNumber: (state, playerId, vertex, tile) => all.reduce((productionNumber, mode) =>
      mode.settledNumber(state, playerId, vertex, { ...tile, productionNumber }), tile.productionNumber),
    // Every mode sees the road, even once one of them has asked for another.
    afterSetupRoad: (...args) => all.map((mode) => mode.afterSetupRoad(...args)).includes(true),
    spentPlacement: (...args) => all.forEach((mode) => mode.spentPlacement(...args)),
    rollSteps: (steps) => all.reduce((next, mode) => mode.rollSteps(next), steps),
    choices: Object.assign({}, ...all.map(({ choices }) => choices)),
    deadline(state) {
      const deadlines = all.flatMap((mode) => mode.deadline(state) ?? []);
      return deadlines.length ? Math.min(...deadlines) : undefined;
    },
    expire: (state, now) => all.map((mode) => mode.expire(state, now)).includes(true),
    prepareSave: (state, now) => all.forEach((mode) => mode.prepareSave(state, now)),
    snapshot: (...args) => Object.assign({}, ...all.map((mode) => mode.snapshot(...args))),
  };
}
