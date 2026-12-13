import { resourceTypes, resources } from "../../../../shared/board";
import { developmentCards, resourceCount, type ActivityLogMention, type MatchAction, type ResourceCounts, type ResourcePayout } from "../../../../shared/match";
import type { CardEffects } from "../cardEffects";
import type { MatchState } from "./turns";

const logLimit = 100;

export function mention(playerId: string | undefined) {
  return { playerId };
}

export function activity(state: MatchState) {
  return (parts: TemplateStringsArray, ...values: (string | number | ReturnType<typeof mention>)[]) => {
    const mentions: ActivityLogMention[] = [];
    let message = parts[0];
    for (const [index, value] of values.entries()) {
      if (typeof value === "object") {
        const name = state.players.find(({ id }) => id === value.playerId)?.name ?? "A player";
        if (value.playerId) mentions.push({ playerId: value.playerId, start: message.length, end: message.length + name.length });
        message += name;
      } else {
        message += value;
      }
      message += parts[index + 1];
    }
    recordActivity(state, message, mentions.length ? mentions : undefined);
  };
}

export function recordActivity(state: MatchState, message: string, mentions?: ActivityLogMention[]) {
  const entries = state.activityLog ??= [];
  entries.push({ id: (entries.at(-1)?.id ?? 0) + 1, message, mentions });
  if (entries.length > logLimit) entries.shift();
}

function resourceList(cards: ResourceCounts) {
  return resourceTypes.flatMap((resource) => {
    const count = cards[resource] ?? 0;
    return count ? [`${count} ${resources[resource].label.toLowerCase()}`] : [];
  }).join(", ");
}

export function recordProduction(state: MatchState, payouts: ResourcePayout[] = []) {
  const byPlayer = new Map<string, ResourceCounts>();
  for (const { tile, playerId, count } of payouts) {
    const terrain = state.board.tiles.find(({ q, r }) => q === tile.q && r === tile.r)?.terrain;
    const resource = resourceTypes.find((candidate) => candidate === terrain);
    if (!resource) continue;
    const cards = byPlayer.get(playerId) ?? {};
    cards[resource] = (cards[resource] ?? 0) + count;
    byPlayer.set(playerId, cards);
  }
  for (const [id, cards] of byPlayer) activity(state)`${mention(id)} received ${resourceList(cards)}.`;
}

export function recordCardEffects(state: MatchState, effects: CardEffects) {
  for (const [id, cards] of Object.entries(effects.discard?.players ?? {})) {
    const count = resourceCount(cards);
    activity(state)`${mention(id)} discarded ${count} ${count === 1 ? "card" : "cards"}${effects.discard?.automatic ? " when time ran out" : ""}.`;
  }
  for (const [id, cards] of Object.entries(effects.resourceChoicePayouts ?? {})) {
    const count = resourceCount(cards);
    activity(state)`${mention(id)} received ${count} bonus ${count === 1 ? "resource" : "resources"}.`;
  }
  if (effects.theft) {
    const { fromPlayerId, toPlayerId } = effects.theft;
    activity(state)`${mention(toPlayerId)} stole a card from ${mention(fromPlayerId)}.`;
  }
  if (effects.trade) {
    const { playerId, otherPlayerId, give, receive } = effects.trade;
    const player = mention(playerId);
    if (otherPlayerId) activity(state)`${player} traded with ${mention(otherPlayerId)}.`;
    else activity(state)`${player} traded ${resourceList(give)} for ${resourceList(receive)} at the bank.`;
  }
  recordProduction(state, effects.setupPayouts);
  recordProduction(state, effects.discoveryPayouts);
}

export function recordAcceptedAction(state: MatchState, playerId: string, action: MatchAction, effects: CardEffects) {
  const player = mention(playerId);
  switch (action.type) {
    case "buyDevelopment":
      activity(state)`${player} bought a development card.`;
      break;
    case "playDevelopment":
      activity(state)`${player} played ${developmentCards[action.card]}.`;
      break;
    case "chooseDevelopment":
      activity(state)`${player} resolved a development card.`;
      break;
    case "moveRobber":
      activity(state)`${player} moved the robber.`;
      break;
  }
  recordCardEffects(state, effects);
}

