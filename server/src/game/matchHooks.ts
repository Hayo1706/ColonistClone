import type { BoardTile } from "../../../shared/board";
import type { BoardEdge, BoardGraph } from "../../../shared/boardGraph";
import type { BuildKind, MatchAction, MatchActionAvailability, MatchSnapshot } from "../../../shared/match";
import type { BuildChoices } from "./building";
import type { CardEffects } from "./cardEffects";
import type { MatchPolicy } from "./matchPolicy";
import type { PlayerRules } from "./playerRules";
import type { MatchState } from "./turn/turns";

export type SetupSiteQuery = {
  rules: PlayerRules;
  graph: BoardGraph;
  // Every open site, and the subset that still leaves room for the remaining setup placements.
  candidates: string[];
  spaced: string[];
  freeRoadsAt: (vertex: string) => number;
};

// Points where an optional mode changes the default game. Features call these through the
// match policy instead of reading a mode's state, so a second mode plugs in the same way.
export type SetupRoadQuery = {
  playerId: string;
  // Every open edge, and the ones that touch the setup building just placed.
  free: BoardEdge[];
  atSite: string[];
};

export type MatchHooks = {
  // Runs once when a game is created. False when this board cannot support the mode.
  start(state: MatchState, now: number): boolean;
  // True while a step before play (such as a draft) holds every normal action.
  holdsPlay(state: MatchState): boolean;
  // Actions a player may take while play is held.
  heldActions(state: MatchState, playerId: string): MatchActionAvailability;
  // Applies an action the mode owns. Undefined when the action is not the mode's.
  applyAction(policy: MatchPolicy, state: MatchState, playerId: string, action: MatchAction, now: number, ready: boolean): false | CardEffects | undefined;

  setupPiece(state: MatchState, playerId: string): BuildKind;
  setupSites(state: MatchState, query: SetupSiteQuery): string[];
  // Whether the ends of other players' setup roads are closed to new setup buildings.
  setupRoadsClaimEnds: boolean;
  // Whether the active player owes another setup road before setup moves on.
  extraSetupRoadDue(state: MatchState): boolean;
  // Edges open to the active player's next setup road.
  setupRoads(state: MatchState, query: SetupRoadQuery): string[];
  afterSetupSettlement(state: MatchState, playerId: string, vertex: string): void;
  // The number a tile would show after this player's next setup settlement at the vertex.
  settledNumber(state: MatchState, playerId: string, vertex: string, tile: BoardTile): BoardTile["productionNumber"];
  // After a setup road. True when the same player places another road first.
  afterSetupRoad(state: MatchState, playerId: string): boolean;
  // A build that used a one-time placement the mode granted.
  spentPlacement(state: MatchState, playerId: string): void;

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
  setupPiece: () => "settlement",
  setupSites: (_state, { spaced }) => spaced,
  setupRoadsClaimEnds: false,
  extraSetupRoadDue: () => false,
  setupRoads: (_state, { atSite }) => atSite,
  afterSetupSettlement: () => {},
  settledNumber: (_state, _playerId, _vertex, tile) => tile.productionNumber,
  afterSetupRoad: () => false,
  spentPlacement: () => {},
  deadline: () => undefined,
  expire: () => false,
  prepareSave: () => {},
  snapshot: () => ({}),
};
