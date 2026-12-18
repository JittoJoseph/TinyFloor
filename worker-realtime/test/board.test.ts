import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { callBoard, encodeInk, type BoardClientMessage, type BoardServerMessage, type BoardShape, type InkShape } from "shared-protocol";
import { Client, ORIGIN, settle, uniqueRoom } from "./client";

/** A page's connection to a board, opened with a ticket the room gave it. */
class BoardClient {
  readonly messages: BoardServerMessage[] = [];
  closeCode: number | null = null;

  constructor(readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      if (event.data !== "pong") this.messages.push(JSON.parse(event.data as string));
    });
    socket.addEventListener("close", (event) => {
      this.closeCode = event.code;
    });
  }

  static async open(room: string, floor: Client, doc = "office", since = 0): Promise<BoardClient> {
    floor.messages.length = 0;
    floor.send({ t: "board_ticket", doc: doc as "office" });
    const { ticket, path } = await floor.next("board_ticket");
    expect(ticket).toBeTruthy();
    expect(path).toBe(`/boards/${room}/${doc}`);
    const response = await exports.default.fetch(`https://realtime.tinyfloor.com${path}?ticket=${encodeURIComponent(ticket!)}${since ? `&since=${since}` : ""}`, {
      headers: { Upgrade: "websocket", Origin: ORIGIN },
    });
    expect(response.status).toBe(101);
    response.webSocket!.accept();
    return new BoardClient(response.webSocket!);
  }

  send(message: BoardClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  async next<T extends BoardServerMessage["t"]>(type: T): Promise<Extract<BoardServerMessage, { t: T }>> {
    for (let waited = 0; waited < 2000; waited += 20) {
      const index = this.messages.findIndex((message) => message.t === type);
      if (index >= 0) return this.messages.splice(index, 1)[0] as Extract<BoardServerMessage, { t: T }>;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`No ${type} message`);
  }
}

const ink = (id: string, by = "someone"): InkShape => ({
  id: `shape:${id}`,
  typeName: "shape",
  kind: "ink",
  x: 10,
  y: 20,
  index: "a1",
  by,
  color: "blue",
  size: "m",
  marker: false,
  pen: false,
  points: encodeInk([0, 0, 5, 5, 10, 3], false),
});

async function floor(room = uniqueRoom()) {
  const ava = await Client.open(room, { name: "Ava" }, "&x=10&y=10");
  const avaId = (await ava.next("welcome")).self.id;
  const ben = await Client.open(room, { name: "Ben" }, "&x=12&y=10");
  const benId = (await ben.next("welcome")).self.id;
  return { room, ava, avaId, ben, benId };
}

describe("boards", () => {
  it("keeps a push, tells the sender it's kept and everyone else what changed", async () => {
    const { room, ava, avaId, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    expect(await a.next("hello")).toMatchObject({ you: avaId, shapes: [], done: true });
    const b = await BoardClient.open(room, ben);
    await b.next("hello");

    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("first", "not-ava") }] });
    expect(await a.next("ack")).toEqual({ t: "ack", n: 1, clock: 1, fix: [{ o: "put", shape: ink("first", avaId) }] });
    // A new shape is its sender's, whatever it says.
    expect(await b.next("ops")).toEqual({ t: "ops", by: avaId, ops: [{ o: "put", shape: ink("first", avaId) }], clock: 1 });

    b.send({ t: "push", n: 1, ops: [{ o: "set", id: "shape:first", fields: { x: 99, by: "ben" } }] });
    await b.next("ack");
    // Passed on as kept: who made it isn't something a change can say.
    expect((await a.next("ops")).ops).toEqual([{ o: "set", id: "shape:first", fields: { x: 99 } }]);

    const c = await BoardClient.open(room, ava);
    const hello = await c.next("hello");
    expect(hello.shapes).toEqual([{ ...ink("first", avaId), x: 99 }]);
    expect(hello.people.map((person) => person.name).sort()).toEqual(["Ava", "Ben"]);
  });

  it("leaves out what isn't a change it can make, and keeps the rest", async () => {
    const { room, ava, avaId, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    const b = await BoardClient.open(room, ben);
    await a.next("hello");
    await b.next("hello");
    a.send({
      t: "push",
      n: 7,
      ops: [
        { o: "put", shape: { ...ink("broken"), color: "url(evil)" } as unknown as BoardShape },
        { o: "set", id: "shape:missing", fields: { x: 1 } },
        { o: "del", id: "shape:missing" },
        { o: "put", shape: ink("good") },
        { o: "set", id: "shape:good", fields: { points: "not packed!" } },
      ],
    });
    // What it couldn't keep comes back as it really is, so the sender's screen goes back to the truth.
    const { fix } = await a.next("ack");
    expect(fix).toEqual([
      { o: "del", id: "shape:broken" },
      { o: "del", id: "shape:missing" },
      { o: "put", shape: ink("good", avaId) },
      { o: "put", shape: ink("good", avaId) },
    ]);
    const { ops } = await b.next("ops");
    expect(ops.map((op) => op.o)).toEqual(["put"]);
  });

  it("keeps no stroke whose points don't read back as a stroke", async () => {
    const { room, ava } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    a.send({
      t: "push",
      n: 1,
      ops: [
        // Base64 that isn't whole bytes, and whole bytes that aren't whole points.
        { o: "put", shape: { ...ink("torn"), points: "AAAAAAAAAAAAA" } },
        { o: "put", shape: { ...ink("ragged"), points: "AAAAAAAAAAAAAAAAAAA=" } },
      ],
    });
    const { fix } = await a.next("ack");
    expect(fix).toEqual([
      { o: "del", id: "shape:torn" },
      { o: "del", id: "shape:ragged" },
    ]);
  });

  it("sends a page coming back only what changed since the clock it saw", async () => {
    const { room, ava, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("stays") }, { o: "put", shape: ink("goes") }] });
    const { clock } = await a.next("ack");
    a.send({ t: "push", n: 2, ops: [{ o: "set", id: "shape:stays", fields: { x: 42 } }, { o: "del", id: "shape:goes" }] });
    await a.next("ack");
    a.send({ t: "push", n: 3, ops: [{ o: "put", shape: ink("later") }] });
    expect((await a.next("ack")).clock).toBe(clock + 2);

    const b = await BoardClient.open(room, ben, "office", clock);
    const hello = await b.next("hello");
    expect(hello.full).toBe(false);
    expect(hello.clock).toBe(clock + 2);
    expect(hello.shapes.map((shape) => [shape.id, shape.x])).toEqual([
      ["shape:stays", 42],
      ["shape:later", 10],
    ]);
    expect(hello.deleted).toEqual(["shape:goes"]);

    const c = await BoardClient.open(room, ben);
    const whole = await c.next("hello");
    expect(whole.full).toBe(true);
    expect(whole.shapes.map((shape) => shape.id).sort()).toEqual(["shape:later", "shape:stays"]);
  });

  it("passes on strokes being drawn and pointers, to the others only", async () => {
    const { room, ava, avaId, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    const b = await BoardClient.open(room, ben);
    await a.next("hello");
    await b.next("hello");
    a.send({ t: "live", id: "shape:live1", color: "red", size: "s", marker: false, pen: false, points: [1, 2, 3, 4] });
    a.send({ t: "cursor", x: 5, y: 6 });
    expect(await b.next("live")).toEqual({ t: "live", by: avaId, id: "shape:live1", color: "red", size: "s", marker: false, pen: false, points: [1, 2, 3, 4] });
    expect(await b.next("cursor")).toEqual({ t: "cursor", by: avaId, x: 5, y: 6 });
    await settle();
    expect(a.messages.filter((message) => message.t === "live" || message.t === "cursor")).toEqual([]);
  });

  it("tells the floor who is at a board, and when they leave", async () => {
    const { room, ava, avaId, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    await settle();
    expect(ben.messages.filter((message) => message.t === "boards").at(-1)).toEqual({ t: "boards", people: { office: [avaId] } });

    a.socket.close(1000);
    await settle();
    expect(ben.messages.filter((message) => message.t === "boards").at(-1)).toEqual({ t: "boards", people: {} });
  });

  it("shows nobody at a board who has left the floor, even if their board never said they went", async () => {
    const { room, ava, avaId, ben } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    await settle();
    expect(ben.messages.filter((message) => message.t === "boards").at(-1)).toEqual({ t: "boards", people: { office: [avaId] } });

    // Off the floor, with the board's connection still open (as one dropped without a word would look).
    ava.socket.close(1000);
    await settle();
    expect(ben.messages.filter((message) => message.t === "boards").at(-1)).toEqual({ t: "boards", people: {} });
    const cara = await Client.open(room, { name: "Cara" });
    expect((await cara.next("welcome")).boards ?? {}).toEqual({});
  });

  it("gives a meeting's board only to the people in it", async () => {
    const { ava } = await floor();
    ava.send({ t: "board_ticket", doc: "meeting-main" });
    expect((await ava.next("board_ticket")).ticket).toBeNull();
    ava.messages.length = 0;
    ava.send({ t: "meeting_join", meeting: "main" });
    await ava.next("meeting_joined");
    ava.send({ t: "board_ticket", doc: "meeting-main" });
    expect((await ava.next("board_ticket")).ticket).toBeTruthy();
  });

  it("says in a meeting's chat who opened its board, once while it stays in use", async () => {
    const { room, ava, avaId, ben } = await floor();
    for (const one of [ava, ben]) {
      one.send({ t: "meeting_join", meeting: "main" });
      await one.next("meeting_joined");
    }
    ben.messages.length = 0;
    const a = await BoardClient.open(room, ava, "meeting-main");
    await a.next("hello");
    await settle();
    const said = ben.messages.filter((message) => message.t === "meeting_said");
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ message: { from: avaId, name: "Ava", kind: "board" } });

    // Left and opened again soon after: not said again.
    a.socket.close(1000);
    await settle();
    const again = await BoardClient.open(room, ava, "meeting-main");
    await again.next("hello");
    await settle();
    expect(ben.messages.filter((message) => message.t === "meeting_said")).toHaveLength(1);

    // Joining late, it's in what was said so far.
    const cara = await Client.open(room, { name: "Cara" });
    await cara.next("welcome");
    cara.send({ t: "meeting_join", meeting: "main" });
    const { chat } = await cara.next("meeting_joined");
    expect((chat ?? []).filter((message) => message.kind === "board")).toHaveLength(1);
  });

  it("gives a call's board only to the two it's named for", async () => {
    const { room, ava, avaId, benId } = await floor();
    const doc = callBoard(avaId, benId);
    ava.send({ t: "board_ticket", doc });
    expect((await ava.next("board_ticket")).ticket).toBeTruthy();
    const cara = await Client.open(room, { name: "Cara" }, "&x=14&y=10");
    await cara.next("welcome");
    cara.send({ t: "board_ticket", doc });
    expect((await cara.next("board_ticket")).ticket).toBeNull();
  });

  it("wipes a demo office's board once nobody is at it", async () => {
    const room = "lobby-7";
    const ava = await Client.open(room, { name: "Ava", role: "guest" });
    await ava.next("welcome");
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("scribble") }] });
    await a.next("ack");
    a.socket.close(1000);
    await settle();
    await settle();
    const b = await BoardClient.open(room, ava);
    expect((await b.next("hello")).shapes).toEqual([]);
  });

  it("doesn't let someone taken out of the office back onto a board with a ticket from before", async () => {
    const { room, ava, avaId } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    ava.messages.length = 0;
    ava.send({ t: "board_ticket", doc: "office" });
    const { ticket, path } = await ava.next("board_ticket");

    await exports.RealtimeAdmin.removeMember(room, avaId);
    await settle();
    expect(a.closeCode).toBeDefined();
    const again = await exports.default.fetch(`https://realtime.tinyfloor.com${path}?ticket=${encodeURIComponent(ticket!)}`, {
      headers: { Upgrade: "websocket", Origin: ORIGIN },
    });
    expect(again.status).toBe(403);
  });

  it("gives a page with a copy from before a wipe the whole board as it is now", async () => {
    const room = "lobby-8";
    const ava = await Client.open(room, { name: "Ava", role: "guest" });
    await ava.next("welcome");
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("before") }] });
    const kept = (await a.next("ack")).clock;
    a.socket.close(1000);
    await settle();
    await settle();
    // Wiped once nobody was at it; someone draws on the new one.
    const b = await BoardClient.open(room, ava);
    await b.next("hello");
    b.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("after") }] });
    await b.next("ack");
    // A page that saw the old board up to its last change comes back.
    const c = await BoardClient.open(room, ava, "office", kept);
    const hello = await c.next("hello");
    expect(hello.full).toBe(true);
    expect(hello.shapes.map((shape) => shape.id)).toEqual([ink("after").id]);
  });

  it("lets a call's board go once nobody has opened it for a long time", async () => {
    const { room, ava, avaId, benId } = await floor();
    const doc = callBoard(avaId, benId);
    const a = await BoardClient.open(room, ava, doc);
    await a.next("hello");
    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("between") }] });
    await a.next("ack");
    a.socket.close(1000);
    await settle();
    const object = env.BOARD.getByName(`board:${room}:${doc}`);
    expect(await runDurableObjectAlarm(object)).toBe(true);
    const b = await BoardClient.open(room, ava, doc);
    expect((await b.next("hello")).shapes).toEqual([]);
  });

  it("forgets a deleted office's boards", async () => {
    const { room, ava } = await floor();
    const a = await BoardClient.open(room, ava);
    await a.next("hello");
    a.send({ t: "push", n: 1, ops: [{ o: "put", shape: ink("kept") }] });
    await a.next("ack");

    await exports.RealtimeAdmin.forgetOffice(room);
    await settle();

    const cara = await Client.open(room);
    await cara.next("welcome");
    const c = await BoardClient.open(room, cara);
    expect((await c.next("hello")).shapes).toEqual([]);
  }, 20_000);
});
