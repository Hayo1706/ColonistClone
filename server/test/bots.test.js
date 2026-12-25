import assert from "node:assert/strict";
import test from "node:test";
import { createRoomLobby, restartMatch } from "../src/rooms/newGame";
import { resolveDefaultGame } from "../src/game/modes/defaultGame";
import { playtestBotAction, botActionDelay } from "../src/game/bots/playtestBots";
import { chooseBotCheat } from "../src/game/bots/cheats";
import { applyMatchAction } from "../src/game/turn/applyMatchAction";
import { advanceExpiredDeadlines, nextDeadline } from "../src/game/turn/turns";
import { defaultMatchSettings } from "../../shared/match";
import savedMatch from "./fixtures/match.json";

// Plays a whole match between bots on a virtual clock. Every move a bot picks must be legal.
function playBotMatch(settings, seats) {
  const players = Array.from({ length: seats }, (_, i) => ({ id: `playtest-bot-${i + 1}`, name: `Bot ${i + 1}` }));
  const state = restartMatch(createRoomLobby(), settings, seats, players);
  delete state.awaitingNewGame;
  const { policy, lifecycle } = resolveDefaultGame(settings);
  let now = 1_000_000;
  lifecycle.connected(state, now, true);
  for (let step = 0; step < 20_000 && !state.winnerId; step += 1) {
    const choice = playtestBotAction(policy, state, now);
    if (choice && (choice.waitUntil ?? now) <= now) {
      assert.ok(applyMatchAction(policy, state, choice.playerId, choice.action, now), JSON.stringify(choice.action));
      now += 250;
      continue;
    }
    const deadline = nextDeadline(policy, state);
    assert.notEqual(deadline, null, "bots stalled with nothing scheduled");
    now = Math.max(now, Math.min(deadline, choice?.waitUntil ?? Infinity));
    advanceExpiredDeadlines(policy, state, now, true);
    lifecycle.connected(state, now, true);
  }
  return state;
}

for (const [label, settings, seats] of [
  ["Standard", { ...defaultMatchSettings, expansionId: "standard", mapId: "classic" }, 4],
  ["Cheat Mode", { ...defaultMatchSettings, expansionId: "standard", mapId: "classic", cheatMode: true }, 3],
  ["Port Priority", { ...defaultMatchSettings, expansionId: "standard", portPriority: true, mapId: "twin-peaks" }, 2],
  ["Seafarers", { ...defaultMatchSettings, expansionId: "seafarers", mapId: "five-isles", winningPoints: 13 }, 3],
  ["Seafarers with every addition", { ...defaultMatchSettings, expansionId: "seafarers", mapId: "sunset-isles", winningPoints: 13,
    portPriority: true, dryStreakRolls: 3, cheatMode: true }, 3],
]) {
  test(`bots finish a ${label} match with legal moves`, () => {
    const state = playBotMatch(settings, seats);
    assert.ok(state.winnerId, "no winner");
    assert.ok(state.turn < 400, `took ${state.turn} turns`);
  });
}

test("bots draft the strongest cheat on offer", () => {
  const state = { players: [], settings: { ...defaultMatchSettings, cheatMode: true }, board: { tiles: [], traders: [] }, random: { seed: 1, draws: 0 } };
  const offers = [{ id: "crowdedCorner" }, { id: "roadSurvey" }, { id: "tijssensCastle" }];
  assert.equal(chooseBotCheat(state, "playtest-bot-1", offers), "roadSurvey");
});

test("bots pause briefly before moves", () => {
  const state = { players: [{ id: "playtest-bot-1" }, { id: "playtest-bot-2" }], activeSeat: 0, random: { seed: 1, draws: 0 } };
  for (let i = 0; i < 20; i += 1) {
    const roll = botActionDelay(state, { playerId: "playtest-bot-1", action: { type: "roll" } });
    const build = botActionDelay(state, { playerId: "playtest-bot-1", action: { type: "end" } });
    const reply = botActionDelay(state, { playerId: "playtest-bot-2", action: { type: "discard" } });
    assert.ok(roll >= 450 && roll <= 1000 && build >= 700 && build <= 1900 && reply >= 500 && reply <= 1300);
  }
});

test("players without the cards an offer asks for decline automatically, also when they lose them later", () => {
  const { policy } = resolveDefaultGame(savedMatch.settings);
  const state = structuredClone(savedMatch);
  state.players.push({ id: "c", name: "Third" });
  state.seatCount = state.players.length;
  state.hands.a = { resources: { ore: 2 }, development: { tradeControl: 1 } };
  state.hands.b.resources = { brick: 2 };
  state.hands.c = { resources: { brick: 1 }, development: {} };
  const act = (id, action) => assert.ok(applyMatchAction(policy, state, id, action, 1000));
  act("a", { type: "offerTrade", give: { ore: 1 }, receive: { brick: 2 } });
  const [offer] = state.tradeOffers;
  assert.deepEqual(offer.responses, { c: "declined" });
  assert.equal(state.deadline, null);
  act("b", { type: "replyTrade", offerId: offer.id, reply: "accept" });
  act("a", { type: "playDevelopment", card: "tradeControl" });
  act("a", { type: "chooseDevelopment", cards: { brick: 1 } });
  assert.deepEqual(offer.responses, { b: "declined", c: "declined" });
  assert.notEqual(state.deadline, null);
});

test("a trade offer nobody can cover is rejected at once", () => {
  const { policy } = resolveDefaultGame(savedMatch.settings);
  const offer = { type: "offerTrade", give: { ore: 1 }, receive: { brick: 2 } };
  for (const [brick, rejected] of [[1, true], [2, false]]) {
    const state = structuredClone(savedMatch);
    state.hands.b.resources = { brick };
    assert.ok(applyMatchAction(policy, state, "a", offer, 1000));
    const made = state.tradeOffers.at(-1);
    assert.equal(made.responses.b === "declined", rejected);
  }
});
