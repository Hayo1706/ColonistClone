import assert from "node:assert/strict";
import test from "node:test";
import savedMatch from "./fixtures/match.json";
import { boardGraph } from "../../shared/boardGraph";
import { activeRules, rulesConflict } from "../../shared/gameModes";
import { playerLongestRoadPath } from "../../shared/longestRoad";
import { defaultMatchSettings } from "../../shared/match";
import { combineHooks, defaultMatchHooks } from "../src/game/matchHooks";
import { resolveMatchPolicy } from "../src/game/matchPolicy";
import { playtestBotAction } from "../src/game/bots/playtestBots";
import { createDefaultGameLifecycle } from "../src/game/turn/defaultGameLifecycle";
import { modeChoiceFor, openModeChoice } from "../src/game/turn/modeChoices";
import { defaultRollSteps, runRollSteps } from "../src/game/turn/rollSteps";
import { nextDeadline } from "../src/game/turn/turns";
import { parseMatchAction } from "../src/rooms/parseMatchAction";

const now = 1000;

// A made-up mode that asks players to pick a number and keeps what they picked.
const picking = {
  choices: {
    pick: {
      options: (_state, playerId) => [`${playerId} only`],
      answer(_policy, state, playerId, _choice, answer) {
        if (![1, 2].includes(answer)) return false;
        (state.picked ??= []).push([playerId, answer]);
        return {};
      },
      automatic: () => 2,
    },
  },
};

function policyWith(...modes) {
  const policy = resolveMatchPolicy(savedMatch.settings);
  const hooks = combineHooks(modes);
  return { ...policy, hooks, rollSteps: hooks.rollSteps(defaultRollSteps) };
}

function playing() {
  const state = structuredClone(savedMatch);
  state.deadline = now + 40_000;
  state.modeChoices = undefined;
  return state;
}

test("modes combine: values pass through each one, and the first to claim an action handles it", () => {
  assert.equal(combineHooks([]), defaultMatchHooks);
  const calls = [];
  const step = (id) => ({ id, run() {} });
  const hooks = combineHooks([
    { setupPiece: (_state, _id, piece) => piece === "settlement" ? "city" : piece, rollSteps: (steps) => [step("before"), ...steps],
      deadline: () => 90, afterSetupRoad: () => { calls.push("first"); return true; }, heldActions: () => ({ one: true }),
      expire: () => { calls.push("expire one"); return true; } },
    { setupPiece: (_state, _id, piece) => `${piece}!`, rollSteps: (steps) => [...steps, step("after")],
      deadline: () => 50, afterSetupRoad: () => { calls.push("second"); return false; }, heldActions: () => ({ two: true }),
      applyAction: () => false, expire: () => { calls.push("expire two"); return false; } },
    { applyAction: () => assert.fail("an earlier mode already claimed the action") },
  ]);
  assert.equal(hooks.setupPiece({}, "a", "settlement"), "city!");
  assert.deepEqual(hooks.rollSteps(defaultRollSteps).map(({ id }) => id), ["before", "production", "dryStreak", "after"]);
  assert.equal(hooks.deadline({}), 50);
  assert.equal(hooks.afterSetupRoad({}, "a"), true);
  assert.equal(hooks.expire({}, now), true);
  assert.deepEqual(calls, ["first", "second", "expire one", "expire two"]);
  assert.deepEqual(hooks.heldActions({}, "a"), { one: true, two: true });
  assert.equal(hooks.applyAction(), false);
  assert.throws(() => combineHooks([picking, picking]), /same kind of choice/);
});

test("additions go on top of any mode, and pairs listed as incompatible are found", () => {
  const settings = { ...defaultMatchSettings, expansionId: "seafarers", mapId: "five-isles", cheatMode: true };
  assert.deepEqual(activeRules(settings), ["seafarers", "cheats"]);
  const everything = activeRules({ ...settings, portPriority: true, dryStreakRolls: 3 });
  assert.deepEqual(everything, ["seafarers", "portPriority", "dryStreak", "cheats"]);
  assert.equal(rulesConflict(everything), undefined);
  const pairs = [{ rules: ["seafarers", "cheats"], reason: "Made up for this test." }];
  assert.equal(rulesConflict(everything, pairs), pairs[0]);
  assert.equal(rulesConflict(["portPriority", "cheats"], pairs), undefined);
});

test("a mode's choice pauses the turn, stays private, and resumes play once everyone answered", () => {
  const policy = policyWith(picking);
  const { applyAction } = createDefaultGameLifecycle(policy);
  const state = playing();
  const answer = (playerId, id, value) =>
    applyAction(state, playerId, parseMatchAction({ type: "answerChoice", id, answer: value }), now, state.revision, true);
  openModeChoice(state, { kind: "pick", waiting: ["a", "b"] }, now);
  openModeChoice(state, { kind: "pick", waiting: ["b"] }, now);
  assert.equal(state.deadline, null);
  assert.equal(state.remainingMs, 40_000);
  assert.equal(state.modeChoices[1].deadline, undefined);
  assert.equal(nextDeadline(policy, state), state.modeChoices[0].deadline);
  assert.deepEqual(modeChoiceFor(policy, state, "a").options, ["a only"]);
  assert.equal(modeChoiceFor(policy, state, "viewer").options, undefined);

  assert.equal(applyAction(state, "a", { type: "end" }, now, state.revision, true), false);
  assert.equal(answer("a", 1, 3), false);
  assert.equal(answer("b", 2, 1), false);
  assert.ok(answer("a", 1, 1));
  assert.equal(answer("a", 1, 1), false);
  // Both players may answer from the same snapshot.
  assert.ok(applyAction(state, "b", { type: "answerChoice", id: 1, answer: 2 }, now, state.revision - 1, true));
  assert.equal(state.modeChoices[0].id, 2);
  assert.equal(state.deadline, null);
  assert.ok(answer("b", 2, 1));
  assert.equal(state.modeChoices, undefined);
  assert.deepEqual(state.picked, [["a", 1], ["b", 2], ["b", 1]]);
  assert.equal(state.deadline, now + 40_000);
});

test("a choice nobody answers settles itself, and bots answer theirs", () => {
  const policy = policyWith(picking);
  const state = playing();
  openModeChoice(state, { kind: "pick", waiting: ["a", "b"] }, now);
  const late = state.modeChoices[0].deadline;
  createDefaultGameLifecycle(policy).alarm(state, late, true);
  assert.deepEqual(state.picked, [["a", 2], ["b", 2]]);
  assert.equal(state.modeChoices, undefined);
  assert.equal(state.deadline, late + 40_000);

  // A choice whose mode has no legal answer still ends.
  openModeChoice(state, { kind: "gone", waiting: ["a"] }, now);
  createDefaultGameLifecycle(policy).alarm(state, state.modeChoices[0].deadline, true);
  assert.equal(state.modeChoices, undefined);

  const withBot = playing();
  withBot.players[1].id = "playtest-bot-1";
  withBot.hands["playtest-bot-1"] = withBot.hands.b;
  openModeChoice(withBot, { kind: "pick", waiting: ["a", "playtest-bot-1"] }, now);
  assert.deepEqual(playtestBotAction(policy, withBot, now),
    { playerId: "playtest-bot-1", action: { type: "answerChoice", id: 1, answer: 2 } });
});

test("roll steps wait for a player and then carry on in order", () => {
  const ran = [];
  const step = (id, run) => ({ id, run(policy, state, at) { ran.push(id); run?.(state, at); } });
  const policy = { ...policyWith(picking), rollSteps: [
    step("ask", (state, at) => openModeChoice(state, { kind: "pick", waiting: ["a"] }, at)), step("after"),
  ] };
  const state = playing();
  state.rollSteps = ["ask", "retired", "after"];
  runRollSteps(policy, state, now);
  assert.deepEqual(ran, ["ask"]);
  // The remaining steps survive a save.
  const saved = JSON.parse(JSON.stringify(state));
  assert.deepEqual(saved.rollSteps, ["retired", "after"]);
  createDefaultGameLifecycle(policy).applyAction(saved, "a", { type: "answerChoice", id: 1, answer: 1 }, now, saved.revision, true);
  assert.deepEqual(ran, ["ask", "after"]);
  assert.equal(saved.rollSteps, undefined);
});

test("another player's corner piece cuts a road without joining roads to ships", () => {
  const { edges } = boardGraph(savedMatch.board);
  const [first] = edges.values();
  const second = [...edges.values()].find(({ id, from, to }) => id !== first.id && [from.id, to.id].includes(first.to.id));
  const roads = [first, second].map(({ id }) => ({ ownerId: "a", edge: id }));
  const length = (...pieces) => playerLongestRoadPath("a", roads, [], edges, undefined, [], pieces).length;
  assert.equal(length(), 2);
  assert.equal(length({ ownerId: "a", vertex: first.to.id }), 2);
  assert.equal(length({ ownerId: "b", vertex: first.to.id }), 1);
});
