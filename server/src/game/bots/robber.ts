import { resourceCount, type RobberStep } from "../../../../shared/match";
import { samePosition, type BoardPosition } from "../../../../shared/board";
import { tileVertices } from "../../../../shared/boardGraph";
import { shipsAround } from "../../../../shared/seafarers";
import { bestBy, tilePips, type BotContext } from "./botContext";

// How much the bot wants to hold back a player: more the closer they are to winning.
function threat(ctx: BotContext, playerId: string) {
  const points = ctx.pointsOf(playerId);
  const goal = ctx.state.settings.winningPoints;
  return 1 + points / Math.max(1, goal) * 2 + (points >= goal - 2 ? 2 : 0);
}

function hasCards(ctx: BotContext, playerId: string) {
  return resourceCount(ctx.state.hands[playerId].resources) > 0;
}

function stealValue(ctx: BotContext, victims: Set<string>) {
  let best = 0;
  for (const id of victims) {
    if (id === ctx.playerId || !hasCards(ctx, id)) continue;
    best = Math.max(best, ctx.weights.robberSteal + Math.min(6, resourceCount(ctx.state.hands[id].resources)) * 0.3 + threat(ctx, id) * 0.5);
  }
  return best;
}

export function robberTargetValue(ctx: BotContext, position: BoardPosition) {
  const { state } = ctx;
  const tile = state.board.tiles.find((candidate) => samePosition(candidate, position));
  if (!tile) {
    // The pirate robs and blocks the ships around a sea hex.
    const ships = shipsAround(state.ships ?? [], position);
    const owners = new Set(ships.map(({ ownerId }) => ownerId));
    let value = stealValue(ctx, owners);
    for (const { ownerId } of ships) value += ownerId === ctx.playerId ? -2.5 : 0.8 * threat(ctx, ownerId);
    return value;
  }
  const vertices = new Set(tileVertices(position).map(({ id }) => id));
  const pips = tilePips(tile);
  let value = 0;
  const owners = new Set<string>();
  for (const building of state.buildings) {
    if (!vertices.has(building.vertex)) continue;
    const amount = pips * (building.kind === "castle" ? 3 : building.kind === "city" ? 2 : 1);
    if (building.ownerId === ctx.playerId) value -= amount * ctx.weights.robberOwnTile;
    else {
      value += amount * threat(ctx, building.ownerId) * ctx.weights.robberThreat;
      owners.add(building.ownerId);
    }
  }
  return value + stealValue(ctx, owners);
}

export function chooseRobberTarget(ctx: BotContext, step: Extract<RobberStep, { type: "move" }>) {
  return bestBy(ctx, step.targets, (position) => robberTargetValue(ctx, position));
}

export function chooseVictim(ctx: BotContext, step: Extract<RobberStep, { type: "victim" }>) {
  return bestBy(ctx, step.playerIds, (id) =>
    Math.min(8, resourceCount(ctx.state.hands[id].resources)) * 0.5 + threat(ctx, id));
}

// How much the robber costs the bot where it stands, which a Move Robber card can fix.
export function robberBurden(ctx: BotContext) {
  const { robber } = ctx.state;
  if (!robber) return 0;
  const tile = ctx.state.board.tiles.find((candidate) => samePosition(candidate, robber));
  if (!tile) return 0;
  const vertices = new Set(tileVertices(robber).map(({ id }) => id));
  return ctx.state.buildings.filter(({ ownerId, vertex }) => ownerId === ctx.playerId && vertices.has(vertex))
    .reduce((total, { kind }) => total + tilePips(tile) * (kind === "castle" ? 3 : kind === "city" ? 2 : 1), 0);
}
