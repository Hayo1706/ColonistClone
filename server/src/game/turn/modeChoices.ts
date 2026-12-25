import type { MatchAction, ModeChoiceSnapshot } from "../../../../shared/match";
import { mergeCardEffects, type CardEffects } from "../cardEffects";
import type { MatchPolicy } from "../matchPolicy";
import { draw } from "../random";
import { pauseTurn, startOrResumeTurn, type MatchState } from "./turns";

// A question a mode puts to one or more players. It is saved with the match, so data must be plain JSON.
// Only the first choice in the list is open. The rest wait their turn.
export type ModeChoice = { id: number; kind: string; waiting: string[]; deadline?: number; data?: unknown };

// How a mode runs one kind of choice. The mode's hooks list its handlers by kind.
export type ModeChoiceHandler = {
  // What this player picks from. Only they receive it.
  options?(state: MatchState, playerId: string, choice: ModeChoice): unknown;
  // Checks and applies an answer from the network. False when it is not legal.
  answer(policy: MatchPolicy, state: MatchState, playerId: string, choice: ModeChoice, answer: unknown, now: number): false | CardEffects;
  // A legal answer for a player who ran out of time, and for bots without a plan of their own.
  automatic(state: MatchState, playerId: string, choice: ModeChoice, random: () => number): unknown;
};

function startFirst(state: MatchState, now: number) {
  const first = state.modeChoices?.[0];
  if (!first) {
    delete state.modeChoices;
    return;
  }
  if (first.deadline !== undefined) return;
  pauseTurn(state, now);
  first.deadline = now + Math.max(10_000, state.settings.turnSeconds * 500);
}

export function openModeChoice(state: MatchState, { kind, waiting, data }: Pick<ModeChoice, "kind" | "waiting" | "data">, now: number) {
  if (!waiting.length) return;
  const id = state.lastModeChoiceId = (state.lastModeChoiceId ?? 0) + 1;
  (state.modeChoices ??= []).push({ id, kind, waiting: [...waiting], ...(data !== undefined && { data }) });
  startFirst(state, now);
}

function finishAnswer(state: MatchState, choice: ModeChoice, playerId: string, now: number) {
  choice.waiting = choice.waiting.filter((id) => id !== playerId);
  if (choice.waiting.length || state.winnerId) return;
  state.modeChoices = state.modeChoices?.filter(({ id }) => id !== choice.id);
  startFirst(state, now);
}

export function applyModeChoice(policy: MatchPolicy, state: MatchState, playerId: string,
  action: Extract<MatchAction, { type: "answerChoice" }>, now: number, ready: boolean): false | CardEffects {
  const choice = state.modeChoices?.[0];
  if (!choice || choice.id !== action.id || !choice.waiting.includes(playerId) || now >= (choice.deadline ?? Infinity)) return false;
  const effects = policy.hooks.choices[choice.kind]?.answer(policy, state, playerId, choice, action.answer, now);
  if (!effects) return false;
  finishAnswer(state, choice, playerId, now);
  state.revision += 1;
  if (ready && !state.winnerId) startOrResumeTurn(policy, state, now);
  return effects;
}

export function expireModeChoice(policy: MatchPolicy, state: MatchState, now: number): CardEffects | undefined {
  const choice = state.modeChoices?.[0];
  if (!choice || now < (choice.deadline ?? Infinity)) return;
  const handler = policy.hooks.choices[choice.kind];
  let effects: CardEffects = {};
  for (const playerId of [...choice.waiting]) {
    if (state.winnerId) break;
    const answered = handler?.answer(policy, state, playerId, choice,
      handler.automatic(state, playerId, choice, () => draw(state)), now);
    if (answered) effects = mergeCardEffects(effects, answered);
    // Move on even when no answer was legal, so a match can never hang on a choice.
    finishAnswer(state, choice, playerId, now);
  }
  state.revision += 1;
  return effects;
}

export function modeChoiceFor(policy: MatchPolicy, state: MatchState, playerId: string): ModeChoiceSnapshot | undefined {
  const choice = state.modeChoices?.[0];
  if (!choice) return;
  const { id, kind, waiting, deadline } = choice;
  return { id, kind, playerIds: waiting, deadline: deadline ?? null,
    options: waiting.includes(playerId) ? policy.hooks.choices[kind]?.options?.(state, playerId, choice) : undefined };
}

export function parseModeChoiceAction(command: { type: unknown }): MatchAction | undefined {
  if (command.type === "answerChoice" && "id" in command && typeof command.id === "number" &&
      Number.isSafeInteger(command.id) && "answer" in command) {
    return { type: "answerChoice", id: command.id, answer: command.answer };
  }
}
