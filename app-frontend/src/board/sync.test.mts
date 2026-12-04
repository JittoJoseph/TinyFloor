import { test } from "node:test";
import assert from "node:assert/strict";
import type { BoardOp, BoardServerMessage, InkShape } from "shared-protocol/board";
import { encodeInk } from "shared-protocol/inkPoints";
import { makeStore, type Shape } from "./model.ts";
import { BoardSync, type CachedBoard } from "./sync.ts";

/** A board's socket, played by the test: what the page sends, and what the board says back. */
class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 1;
  sent: { t: string; n?: number; ops?: BoardOp[] }[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.last = this;
    queueMicrotask(() => this.onopen?.());
  }
  send(text: string) {
    if (text !== "ping") this.sent.push(JSON.parse(text));
  }
  close() {}
  say(message: BoardServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  pushes() {
    return this.sent.filter((message) => message.t === "push");
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
(globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);
(globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = (id: number) => clearTimeout(id);

const ink = (id: string, x = 0): Shape =>
  ({ id: `shape:${id}`, typeName: "shape", kind: "ink", x, y: 0, index: "a1", by: "ava", color: "black", size: "m", marker: false, pen: false, points: encodeInk([0, 0, 4, 4], false) }) as InkShape as Shape;

const ben = { id: "ben", name: "Ben", character: "Adam" };
const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const hello = (more: Partial<Extract<BoardServerMessage, { t: "hello" }>> = {}): BoardServerMessage => ({
  t: "hello",
  you: "ava",
  people: [ben],
  clock: 1,
  full: true,
  shapes: [],
  deleted: [],
  done: true,
  ...more,
});

async function connected() {
  const store = makeStore();
  const sync = new BoardSync(store, async () => "ws://board?ticket=t");
  sync.start();
  await wait(5);
  const socket = FakeSocket.last!;
  socket.say(hello());
  return { store, sync, socket };
}

test("a shape added and moved before it's sent goes as one put, where it ended", async () => {
  const { store, sync, socket } = await connected();
  store.put([ink("first")]);
  await wait(5);
  store.put([{ ...store.get(ink("first").id)!, x: 30 } as Shape]);
  await wait();
  const pushes = socket.pushes();
  assert.equal(pushes.length, 1);
  assert.deepEqual(
    pushes[0].ops!.map((op) => (op.o === "put" ? [op.o, op.shape.x] : [op.o])),
    [["put", 30]],
  );
  sync.stop();
});

test("a shape added and taken off before it's sent is never sent", async () => {
  const { store, sync, socket } = await connected();
  store.put([ink("gone")]);
  await wait(5);
  store.remove([ink("gone").id]);
  await wait();
  assert.equal(socket.pushes().length, 0);
  sync.stop();
});

test("your change the board hasn't confirmed stays on top of someone else's", async () => {
  const { store, sync, socket } = await connected();
  socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: ink("shared") }], clock: 2 });
  await wait(5);
  store.put([{ ...store.get(ink("shared").id)!, x: 50 } as Shape]);
  await wait();
  // Ben's move lands before the board confirms ours: the board applies ours after his.
  socket.say({ t: "ops", by: "ben", ops: [{ o: "set", id: ink("shared").id, fields: { x: 10, y: 7 } }], clock: 3 });
  await wait(5);
  const shape = store.get(ink("shared").id) as Shape;
  assert.equal(shape.x, 50);
  assert.equal(shape.y, 7);
  sync.stop();
});

test("a change the board couldn't keep goes back to how the board has it", async () => {
  const { store, sync, socket } = await connected();
  store.put([ink("refused")]);
  await wait();
  const [push] = socket.pushes();
  socket.say({ t: "ack", n: push.n!, clock: 1, fix: [{ o: "del", id: ink("refused").id }] });
  await wait(5);
  assert.equal(store.get(ink("refused").id), undefined);
  assert.ok(sync.settled);
  sync.stop();
});

test("a pile of changes from others is taken in as one, once a frame", async () => {
  const { store, sync, socket } = await connected();
  let changes = 0;
  store.listen(() => changes++, { source: "remote", scope: "document" });
  for (let i = 0; i < 20; i++) socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: ink(`many${i}`) }], clock: 2 + i });
  await wait(20);
  assert.equal(store.allRecords().length, 20);
  assert.equal(changes, 1);
  sync.stop();
});

test("coming back, it asks for what changed since its clock, and sends again what wasn't confirmed", async () => {
  const { store, sync, socket } = await connected();
  socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: ink("theirs") }, { o: "put", shape: ink("removed") }], clock: 5 });
  store.put([ink("mine")]);
  await wait();
  assert.equal(socket.pushes().length, 1);
  // The connection drops before the ack.
  socket.onclose?.({ code: 1006 });
  await wait(600);
  const again = FakeSocket.last!;
  assert.notEqual(again, socket);
  assert.match(again.url, /since=5$/);
  again.say(hello({ clock: 7, full: false, shapes: [ink("theirs", 9)], deleted: [ink("removed").id] }));
  assert.equal((store.get(ink("theirs").id) as Shape).x, 9);
  assert.equal(store.get(ink("removed").id), undefined);
  assert.ok(store.get(ink("mine").id), "ours is put back on top");
  await wait();
  assert.deepEqual(
    again.pushes().flatMap((push) => push.ops!.map((op) => (op.o === "put" ? op.shape.id : op.o))),
    [ink("mine").id],
  );
  sync.stop();
});

test("refused on the way back to a board it was at, it asks again, keeping what it has; refused at first, it doesn't", async () => {
  let answer: string | null = "ws://board?ticket=t";
  const store = makeStore();
  const sync = new BoardSync(store, async () => answer);
  sync.start();
  await wait(5);
  const socket = FakeSocket.last!;
  socket.say(hello({ clock: 3, shapes: [ink("kept")] }));
  // The room restarts: the call's other half isn't back yet, so no ticket.
  answer = null;
  socket.onclose?.({ code: 1006 });
  await wait(600);
  assert.equal(sync.status.get(), "offline");
  assert.ok(store.get(ink("kept").id));
  answer = "ws://board?ticket=t2";
  await wait(1600);
  assert.notEqual(FakeSocket.last, socket);
  assert.match(FakeSocket.last!.url, /ticket=t2&since=3$/);
  sync.stop();

  const never = new BoardSync(makeStore(), async () => null);
  never.start();
  await wait(5);
  assert.equal(never.status.get(), "denied");
  never.stop();
});

test("a stroke being drawn by someone else goes when its shape lands", async () => {
  const { sync, socket } = await connected();
  socket.say({ t: "live", by: "ben", id: "shape:stroke1", color: "red", size: "s", marker: false, pen: false, points: [1, 2, 3, 4] });
  assert.equal(sync.live.size, 1);
  socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: { ...ink("stroke1"), by: "ben" } as InkShape }], clock: 2 });
  await wait(5);
  assert.equal(sync.live.size, 0);
  sync.stop();
});

test("alone at a board, changes go in fewer, bigger batches", async () => {
  const store = makeStore();
  const sync = new BoardSync(store, async () => "ws://board?ticket=t");
  sync.start();
  await wait(5);
  const socket = FakeSocket.last!;
  socket.say(hello({ people: [] }));
  store.put([ink("alone")]);
  await wait(200);
  assert.equal(socket.pushes().length, 0);
  await wait(600);
  assert.equal(socket.pushes().length, 1);
  sync.stop();
});

test("a board opens on this browser's copy, asks only for what changed, never flashes what was erased, and keeps the board's copy", async () => {
  const kept = new Map<string, CachedBoard>([["room#office", { clock: 4, shapes: [ink("older"), ink("stale")] }]]);
  const cache = { key: "room#office", read: async (key: string) => kept.get(key) ?? null, write: async (key: string, board: CachedBoard) => void kept.set(key, board) };
  const store = makeStore();
  const sync = new BoardSync(store, async () => "ws://board?ticket=t", cache);
  sync.start();
  await wait(5);
  assert.equal(store.get(ink("stale").id), undefined, "held back while the board is quick to answer");
  const socket = FakeSocket.last!;
  assert.match(socket.url, /since=4$/);
  socket.say(hello({ clock: 6, full: false, shapes: [ink("older", 9)], deleted: [ink("stale").id] }));
  assert.equal((store.get(ink("older").id) as Shape).x, 9);
  assert.equal(store.get(ink("stale").id), undefined, "gone from the board, never on the screen");
  sync.stop();
  assert.equal(kept.get("room#office")!.clock, 6);
  assert.deepEqual(kept.get("room#office")!.shapes.map((shape) => shape.id), [ink("older").id]);
});

test("a board slow to answer shows this browser's copy meanwhile; one wiped since comes whole and clears it", async () => {
  const kept = new Map<string, CachedBoard>([["k", { clock: 4, shapes: [ink("drawn")] }]]);
  const cache = { key: "k", read: async (key: string) => kept.get(key) ?? null, write: async () => {} };
  const store = makeStore();
  const sync = new BoardSync(store, async () => "ws://board?ticket=t", cache);
  sync.start();
  await wait(600);
  assert.ok(store.get(ink("drawn").id), "shown once the board is slow");
  FakeSocket.last!.say(hello({ clock: 9, full: true, shapes: [], deleted: [] }));
  assert.equal(store.get(ink("drawn").id), undefined);
  sync.stop();
});

test("started, stopped and started again at once (as React does in development), it opens one connection", async () => {
  let made = 0;
  const Real = (globalThis as unknown as { WebSocket: typeof FakeSocket }).WebSocket;
  class Counted extends FakeSocket {
    constructor(url: string) {
      super(url);
      made++;
    }
  }
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = Counted;
  const store = makeStore();
  const cache = { key: "k", read: async (): Promise<CachedBoard | null> => null, write: async () => {} };
  const sync = new BoardSync(store, async () => "ws://board?ticket=t", cache);
  sync.start();
  sync.stop();
  sync.start();
  await wait(30);
  assert.equal(made, 1);
  sync.stop();
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = Real;
});

test("someone else's change and the confirmation of yours, arriving together, leave yours on top", async () => {
  const { store, sync, socket } = await connected();
  socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: ink("both") }], clock: 2 });
  await wait(5);
  store.put([{ ...store.get(ink("both").id)!, x: 50 } as Shape]);
  await wait();
  const [push] = socket.pushes();
  // Ben's move reached the board first, then ours: both answers land in one frame.
  socket.say({ t: "ops", by: "ben", ops: [{ o: "set", id: ink("both").id, fields: { x: 10 } }], clock: 3 });
  socket.say({ t: "ack", n: push.n!, clock: 4 });
  await wait(5);
  assert.equal((store.get(ink("both").id) as Shape).x, 50);
  assert.ok(sync.settled);
  sync.stop();
});

test("a full board still sends moves and deletions, which make room", async () => {
  const { store, sync, socket } = await connected();
  socket.say({ t: "ops", by: "ben", ops: [{ o: "put", shape: ink("kept") }], clock: 2 });
  await wait(5);
  socket.say({ t: "error", code: "full" });
  assert.equal(sync.full.get(), true);
  store.remove([ink("kept").id]);
  await wait();
  assert.equal(socket.pushes().at(-1)?.ops?.[0]?.o, "del");
  socket.say({ t: "ack", n: socket.pushes().at(-1)!.n!, clock: 3 });
  await wait(5);
  assert.equal(sync.full.get(), false);
  sync.stop();
});

test("what someone was drawing when they left goes with them", async () => {
  const { sync, socket } = await connected();
  socket.say({ t: "live", by: "ben", id: "shape:unfinished", color: "red", size: "s", marker: false, pen: false, points: [1, 2, 3, 4] });
  assert.equal(sync.live.size, 1);
  socket.say({ t: "left", id: "ben" });
  assert.equal(sync.live.size, 0);
  sync.stop();
});
