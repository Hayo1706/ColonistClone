import { resourceTypes, resources, samePosition } from "../../../../shared/board";
import { developmentCards, resourceCount, type ActivityLogMention, type MatchAction, type ResourceCounts, type ResourcePayout } from "../../../../shared/match";
import { selectedResource } from "../../../../shared/resourceSelection";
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

export function recordActivity(state: MatchState, message: string, mentions?: ActivityLogMention[], round?: number) {
  const entries = state.activityLog ??= [];
  entries.push({
    id: (entries.at(-1)?.id ?? 0) + 1,
    message,
    turn: state.setup || state.awaitingNewGame ? undefined : state.turn,
    round,
    mentions,
  });
  if (entries.length > logLimit) entries.shift();
}

// A round is one turn for every seat, numbered like the rounds that unlock cheats in completedRollRounds.
export function recordRoundStart(state: MatchState) {
  const finishedTurns = state.turn - 1;
  if (finishedTurns % state.seatCount !== 0) return;
  const round = finishedTurns / state.seatCount + 1;
  recordActivity(state, `Round ${round}`, undefined, round);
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

const ordinalRules = new Intl.PluralRules("en", { type: "ordinal" });
const ordinalSuffixes: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };

function ordinal(count: number) {
  return `${count}${ordinalSuffixes[ordinalRules.select(count)] ?? "th"}`;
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
    const victims = (state.robberies ??= {})[toPlayerId] ??= {};
    const count = victims[fromPlayerId] = (victims[fromPlayerId] ?? 0) + 1;
    activity(state)`${mention(toPlayerId)} robbed ${mention(fromPlayerId)}${count > 1 ? ` for the ${ordinal(count)} time` : ""}.`;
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
    case "chooseDevelopment": {
      const resource = effects.takeTwo ? undefined : selectedResource(action.cards);
      const card = resource ? developmentCards.tradeControl : developmentCards.harvest;
      const count = effects.takeAllMovements?.reduce((total, movement) => total + movement.count, 0) ?? 0;
      const taken = resourceList(effects.takeTwo?.cards ?? (resource ? { [resource]: count } : {}));
      const result = taken ? `took ${taken}`
        : resource ? `chose ${resources[resource].label.toLowerCase()} and took none`
        : "took no resources";
      const played = ` played ${card}`;
      const entry = state.activityLog?.findLast(({ message, mentions }) => {
        const actor = mentions?.[0];
        return actor?.playerId === playerId && message.slice(actor.end) === `${played}.`;
      });
      if (entry) entry.message = `${entry.message.slice(0, -1)} and ${result}.`;
      else activity(state)`${player}${played} and ${result}.`;
      break;
    }
    case "moveRobber":
      if (samePosition(action.target, state.pirate ?? null)) activity(state)`${player} moved the pirate.`;
      else activity(state)`${player} moved the robber.`;
      break;
  }
  recordCardEffects(state, effects);
}

