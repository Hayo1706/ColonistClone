import { copiesPerResource, resourceTypes } from "../../../../shared/board";
import { cardTypes, type Card } from "../../../../shared/cards";
import type { CardCounts } from "../../../../shared/match";
import { bestBy, type BotContext } from "./botContext";
import { bankRate, type Plan } from "./plans";

type Wants = { now: CardCounts; goal: CardCounts; next: CardCounts };

// What the bot's best goals still ask for: the next move, the rest of that goal, and the runner-up.
export function wantsFor(plans: readonly Plan[]): Wants {
  const [first, second] = [...plans].sort((a, b) => b.priority - a.priority);
  return { now: first?.cost ?? {}, goal: first?.total ?? {}, next: second?.total ?? {} };
}

function desire(ctx: BotContext, wants: Wants, held: number, type: Card) {
  return (held < (wants.now[type] ?? 0) ? 12 : 0) + (held < (wants.goal[type] ?? 0) ? 5 : 0) +
    (held < (wants.next[type] ?? 0) ? 2.5 : 0) + ctx.scarcity[type] * ctx.need[type] - held * 0.45;
}

// Cards to take from what is available, such as gold, Take Two, or a port reward.
export function chooseTakenCards(ctx: BotContext, wants: Wants, count: number, available: CardCounts): CardCounts {
  const remaining = { ...available };
  const planned = { ...ctx.hand };
  const cards: CardCounts = {};
  for (let i = 0; i < count; i += 1) {
    const type = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } },
      cardTypes.filter((type) => (remaining[type] ?? 0) > 0), (type) => desire(ctx, wants, planned[type] ?? 0, type));
    if (!type) break;
    remaining[type] = (remaining[type] ?? 0) - 1;
    planned[type] = (planned[type] ?? 0) + 1;
    cards[type] = (cards[type] ?? 0) + 1;
  }
  return cards;
}

// Cards to give up to the robber: the ones furthest from any goal, from the bot's largest piles.
export function chooseDiscards(ctx: BotContext, wants: Wants, count: number): CardCounts {
  const planned = { ...ctx.hand };
  const cards: CardCounts = {};
  for (let i = 0; i < count; i += 1) {
    const type = bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } },
      cardTypes.filter((type) => (planned[type] ?? 0) > 0), (type) => {
        const held = planned[type] ?? 0;
        return held - 2.2 * Math.min(held, wants.now[type] ?? 0) - Math.min(held, wants.goal[type] ?? 0) -
          0.6 * Math.min(held, wants.next[type] ?? 0) - ctx.scarcity[type] * 0.4;
      });
    if (!type) break;
    planned[type] = (planned[type] ?? 0) - 1;
    cards[type] = (cards[type] ?? 0) + 1;
  }
  return cards;
}

// Take All: the resource that brings in the most useful cards. Other players' totals are public,
// since every card is either in the bank or in someone's hand.
export function takeAllChoice(ctx: BotContext, wants: Wants) {
  const choices = resourceTypes.map((type) => {
    const count = Math.max(0, copiesPerResource - (ctx.bank[type] ?? 0) - (ctx.hand[type] ?? 0));
    const held = ctx.hand[type] ?? 0;
    const useful = Math.max(0, (wants.now[type] ?? 0) - held) + Math.max(0, (wants.goal[type] ?? 0) - held);
    // Cards past the goal still trade at the bot's bank rate.
    const value = Math.min(count, useful) * 1.6 + Math.max(0, count - useful) / bankRate(ctx, type) * 1.2;
    return { type, count, value };
  });
  return bestBy({ ...ctx, profile: { ...ctx.profile, noise: 0 } }, choices, ({ value }) => value);
}
