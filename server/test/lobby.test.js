import assert from "node:assert/strict";
import test from "node:test";
import { MatchRoom } from "../src/rooms/MatchRoom";
import { botProfileFor, botProfiles } from "../src/game/bots/botProfiles";
import { defaultMatchSettings, harderBotDifficulty } from "../../shared/match";

globalThis.WebSocket ??= { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };

// A room of browser guests who join through the normal sign-in.
function openRoom() {
  let stored;
  const sockets = [];
  const storage = {
    get: () => structuredClone(stored),
    put(_key, value) { stored = structuredClone(value); },
    setAlarm() {},
    transaction: (run) => run(storage),
  };
  const ctx = { storage, getWebSockets: () => sockets, blockConcurrencyWhile: (run) => run() };
  const room = new MatchRoom(ctx, { LOCAL_MATCHES: "true" });
  let joined = 0;
  return {
    get state() { return stored; },
    async join(number) {
      const id = `guest:00000000-0000-0000-0000-${String(number).padStart(12, "0")}`;
      let attachment = { instance: "local-test", authDeadline: Date.now() + 10_000 };
      const socket = {
        id, readyState: WebSocket.OPEN,
        deserializeAttachment: () => attachment,
        // Joins in one test can share a millisecond, so number them to keep their order.
        serializeAttachment(value) { attachment = value?.joinedAt ? { ...value, joinedAt: socket.order ??= ++joined } : value; },
        send(data) {
          const message = JSON.parse(data);
          if (message.type === "snapshot") { this.lobby = message.lobby; this.snapshot = message; this.error = undefined; }
          else this.error = message.message;
        },
        close() { this.readyState = WebSocket.CLOSED; },
      };
      sockets.push(socket);
      await room.webSocketMessage(socket, JSON.stringify({ type: "join", token: id }));
      return socket;
    },
    async leave(socket) {
      socket.readyState = WebSocket.CLOSED;
      await room.webSocketClose(socket, 1000, "");
    },
    async send(socket, action) {
      socket.error = undefined;
      await room.webSocketMessage(socket, JSON.stringify({ ...action, revision: stored.revision }));
      return socket.error;
    },
  };
}

const start = { type: "newGame", settings: { ...defaultMatchSettings, expansionId: "standard", mapId: "classic" }, confirmReset: true };
const spectate = (playerId, spectating = true) => ({ type: "setSpectating", playerId, spectating });

test("only the host starts, once every player is ready", async () => {
  const room = openRoom();
  const [a, b] = [await room.join(1), await room.join(2)];
  assert.equal(b.lobby.hostId, a.id);
  assert.deepEqual(b.lobby.readyIds, [a.id]);
  assert.match(await room.send(a, start), /Waiting for Player 2/);
  await room.send(b, { type: "setReady", ready: true });
  assert.match(await room.send(b, start), /Only the host/);
  await room.send(b, { type: "setReady", ready: false });
  assert.match(await room.send(a, start), /Waiting/);
  await room.send(b, { type: "setReady", ready: true });
  assert.equal(await room.send(a, start), undefined);
  assert.equal(room.state.awaitingNewGame, undefined);
  assert.equal(room.state.seatCount, 2);
  // The next game needs everyone to get ready again.
  assert.deepEqual(a.lobby.readyIds, [a.id]);
  assert.match(await room.send(a, start), /Waiting/);
});

test("the host moves players to spectator and hands over the role by spectating", async () => {
  const room = openRoom();
  const [a, b, c] = [await room.join(1), await room.join(2), await room.join(3)];
  assert.match(await room.send(b, spectate(c.id)), /Only the host/);
  await room.send(a, spectate(c.id));
  assert.deepEqual(a.lobby.spectators.map(({ id }) => id), [c.id]);
  assert.match(await room.send(c, { type: "setReady", ready: true }), /Take a seat/);
  assert.equal(a.lobby.nextHostId, b.id);
  await room.send(a, spectate(a.id));
  assert.equal(b.lobby.hostId, b.id);
  assert.equal(await room.send(b, start), undefined);
  assert.deepEqual(room.state.players.map(({ id }) => id), [b.id]);
  assert.equal(a.snapshot.spectator, true);
  // Watching a game does not stop someone from sitting down for the next one, without becoming host again.
  await room.send(a, spectate(a.id, false));
  assert.deepEqual(a.lobby.players.map(({ id }) => id), [b.id, a.id]);
  await room.send(a, { type: "setReady", ready: true });
  assert.deepEqual(a.lobby.readyIds, [b.id, a.id]);
  assert.equal(a.lobby.hostId, b.id);
  const before = structuredClone(room.state);
  await room.send(a, { type: "end" });
  assert.deepEqual(room.state, before);
});

test("a lone host can step down and the next seated player becomes host", async () => {
  const room = openRoom();
  const a = await room.join(1);
  await room.send(a, spectate(a.id));
  assert.equal(a.lobby.hostId, undefined);
  assert.match(await room.send(a, start), /Only the host/);
  const b = await room.join(2);
  assert.equal(b.lobby.hostId, b.id);
  await room.send(a, spectate(a.id, false));
  assert.equal(b.lobby.hostId, b.id);
});

test("a disconnected host is covered and gets the role back", async () => {
  const room = openRoom();
  const [a, b] = [await room.join(1), await room.join(2)];
  await room.leave(a);
  assert.equal(b.lobby.hostId, b.id);
  assert.deepEqual(b.lobby.players.map(({ id }) => id), [b.id]);
  await room.join(1);
  assert.equal(b.lobby.hostId, a.id);
});

test("bots are ready, fill seats, and play at the chosen difficulty", async () => {
  const room = openRoom();
  const a = await room.join(1);
  const change = (update) => room.send(a, { type: "updateGameSetup", change: update });
  await change({ seatLineup: ["playtest-bot-1", a.id, "bot:2"] });
  assert.deepEqual(a.lobby.readyIds, ["playtest-bot-1", a.id, "playtest-bot-2"]);
  assert.equal(a.lobby.players[0].difficulty, "hard");
  await change({ botDifficulty: { botId: "playtest-bot-2", difficulty: harderBotDifficulty("hard") } });
  assert.equal(a.lobby.players[2].difficulty, "easy");
  assert.ok(await change({ botDifficulty: { botId: "playtest-bot-3", difficulty: "easy" } }));
  assert.equal(await room.send(a, start), undefined);
  assert.equal(room.state.seatCount, 3);
  assert.equal(botProfileFor(room.state, "playtest-bot-1"), botProfiles.hard);
  assert.equal(botProfileFor(room.state, "playtest-bot-2"), botProfiles.easy);
  // The rematch keeps the same bots.
  assert.equal(a.lobby.players[2].difficulty, "easy");
});

test("eight players fill the table and a ninth waits for a seat", async () => {
  const room = openRoom();
  const people = [];
  for (let number = 1; number <= 9; number += 1) people.push(await room.join(number));
  const [host, ninth] = [people[0], people[8]];
  assert.deepEqual(host.lobby.spectators.map(({ id }) => id), [ninth.id]);
  assert.match(await room.send(ninth, spectate(ninth.id, false)), /Every seat/);
  await room.send(host, spectate(people[3].id));
  assert.ok(host.lobby.players.some(({ id }) => id === ninth.id));
  for (const person of people) if (person !== people[3]) await room.send(person, { type: "setReady", ready: true });
  assert.equal(await room.send(host, start), undefined);
  assert.equal(room.state.seatCount, 8);
  assert.equal(ninth.snapshot.spectator, undefined);
  assert.equal(people[3].snapshot.spectator, true);
});
