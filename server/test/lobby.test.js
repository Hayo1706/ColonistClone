import assert from "node:assert/strict";
import test from "node:test";
import { verifyMatchJoin } from "../src/auth/matchAdmission";
import worker from "../src/index";
import { MatchRoom } from "../src/rooms/MatchRoom";
import { botProfileFor, botProfiles } from "../src/game/bots/botProfiles";
import { defaultMatchSettings, harderBotDifficulty } from "../../shared/match";

globalThis.WebSocket ??= { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 };

// A room of guests who join through the normal sign-in.
function openRoom(instance = "local-test") {
  let stored;
  const sockets = [];
  const storage = {
    get: () => structuredClone(stored),
    put(_key, value) { stored = structuredClone(value); },
    delete() { stored = undefined; },
    setAlarm() {},
    deleteAlarm() {},
    transaction: (run) => run(storage),
  };
  const ctx = { storage, getWebSockets: () => sockets, blockConcurrencyWhile: (run) => run() };
  const room = new MatchRoom(ctx, { LOCAL_MATCHES: "true" });
  let joined = 0;
  return {
    get state() { return stored; },
    open: (url = `https://room/match/${instance}`) => room.fetch(new Request(url, { method: "POST" })),
    async join(number, name) {
      const id = `guest:00000000-0000-0000-0000-${String(number).padStart(12, "0")}`;
      let attachment = { instance, authDeadline: Date.now() + 10_000 };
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
      await room.webSocketMessage(socket, JSON.stringify({ type: "join", token: id, name }));
      return socket;
    },
    alarm: () => room.alarm(),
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

test("people playing keep the room open, and an idle room still expires", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const hour = 3_600_000;
  const room = openRoom();
  const [a, b] = [await room.join(1), await room.join(2)];
  assert.equal(room.state.expiresAt, now + 6 * hour);
  now += hour;
  await room.send(b, { type: "setReady", ready: true });
  assert.equal(room.state.expiresAt, now + 6 * hour);
  await room.send(a, start);
  now += 5 * hour;
  await room.alarm();
  const { expiresAt } = room.state;
  assert.equal(expiresAt, now + hour);
  // A refused move does not count as playing.
  const [active, waiting] = room.state.activeSeat === 0 ? [a, b] : [b, a];
  assert.ok(await room.send(waiting, { type: "build", kind: "settlement", target: "nowhere" }));
  assert.equal(room.state.expiresAt, expiresAt);
  const [target] = active.snapshot.options.settlement;
  assert.equal(await room.send(active, { type: "build", kind: "settlement", target }), undefined);
  assert.equal(room.state.expiresAt, now + 6 * hour);
  now += 6 * hour;
  await room.alarm();
  assert.equal(room.state, undefined);
});

test("bots only move instantly in test rooms", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  for (const [instance, instant] of [["local-test", true], ["web-ABCD2345", false]]) {
    const room = openRoom(instance);
    await room.open();
    const ann = await room.join(1, "Ann");
    const seatLineup = ["bot:1", ann.snapshot.yourId];
    assert.equal(await room.send(ann, { type: "updateGameSetup", change: { seatLineup } }), undefined);
    assert.equal(await room.send(ann, start), undefined);
    assert.equal(room.state.pendingBotAction.at === Date.now(), instant);
  }
});

test("private lobbies only get God mode from a development Worker", async () => {
  for (const [LOCAL_MATCHES, god, expected] of [[undefined, "?god", undefined], ["true", "", undefined], ["true", "?god", true]]) {
    let room;
    const MATCHES = {
      idFromName(instance) { room = openRoom(instance); },
      get: () => ({ fetch: (url) => room.open(url) }),
    };
    assert.equal((await worker.request(`/rooms${god}`, { method: "POST" }, { MATCHES, LOCAL_MATCHES })).status, 201);
    assert.equal(room.state.godMode, expected);
  }
});

test("a private lobby must be opened first, and only once", async () => {
  const room = openRoom("web-ABCD2345");
  const early = await room.join(1, "Ann");
  assert.match(early.error, /doesn't exist/);
  assert.equal(early.readyState, WebSocket.CLOSED);
  assert.equal(room.state, undefined);
  assert.equal((await room.open()).status, 201);
  assert.equal((await room.open()).status, 409);
  assert.equal((await openRoom("web-short").open()).status, 404);
  assert.equal((await openRoom("local-test").open()).status, 404);
});

test("browser guests keep their seat without sharing the token that proves it", async () => {
  const room = openRoom("web-ABCD2345");
  await room.open();
  const [ann, second] = [await room.join(1, "  Ann\u202e\n "), await room.join(2, "ann")];
  assert.deepEqual(ann.lobby.players.map(({ name }) => name), ["Ann", "ann 2"]);
  assert.ok(!JSON.stringify(second.snapshot).includes(ann.id));
  const { yourId } = ann.snapshot;
  await room.leave(ann);
  // Another player's public ID is not a way in.
  assert.ok(second.snapshot.players.some(({ id }) => id === yourId));
  assert.equal(await verifyMatchJoin({}, "web-ABCD2345", yourId, "Ann"), undefined);
  const back = await room.join(1, "Annie");
  assert.equal(back.snapshot.yourId, yourId);
  assert.equal(back.lobby.hostId, yourId);
  assert.equal(back.lobby.players[0].name, "Annie");
  assert.equal((await room.join(3, "")).lobby.players[2].name, "Player 1");
  assert.equal([...(await room.join(4, "x".repeat(90))).lobby.players[3].name].length, 20);
});

test("a closed private lobby stays closed", async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const room = openRoom("web-ABCD2345");
  await room.open();
  await room.leave(await room.join(1, "Ann"));
  now += 6 * 3_600_000;
  assert.match((await room.join(1, "Ann")).error, /has closed/);
});
