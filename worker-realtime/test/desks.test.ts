import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FLOOR, LOBBY_DESK_HOLD_MS, LOBBY_PIECE_MS, deskArrival, deskOfSeat, deskSeats, fitsIn, seatTile, signTicket, spotKey, type ServerMessage } from "shared-protocol";
import { CAMPUS_LAYOUT, layoutFloor } from "shared-protocol/layout";
import { Desks } from "../src/desks";
import { Client, ORIGIN, settle, uniqueRoom } from "./client";

const DESK_SEATS = deskSeats();
const DESK = DESK_SEATS[0];
const OTHER_DESK = DESK_SEATS[1];
const MEETING_CHAIR = FLOOR.seats.find((seat) => seat.zone === "meeting")!.id;
/** The old floor's desks (48 tiles wide, before Campus), as claims on them were stored. */
const OLD_WIDTH = 48;
const OLD_DESKS = [358, 364, 501, 508, 611, 618, 755, 761, 934, 940, 1079, 1085, 1189, 1194, 1332, 1338];
/** Where an old claim was, as a place on Campus: the same part of the office. */
const onCampus = (old: number) => ({
  x: ((old % OLD_WIDTH) / OLD_WIDTH) * FLOOR.shell.size[0],
  y: (Math.floor(old / OLD_WIDTH) / 32) * FLOOR.shell.size[1],
});
/** A copy of the demo office of its own, so tests don't share one. */
const demoCopy = () => `lobby-${1000 + Math.floor(Math.random() * 9000)}`;
/** The room takes a few actions a second from anyone; these come one at a time. */
const pace = () => new Promise((resolve) => setTimeout(resolve, 260));
const away = (seat: number, at: { x: number; y: number }) => Math.hypot(seatTile(seat).x - at.x, seatTile(seat).y - at.y);

describe("desks", () => {
  it("lets a member make a desk theirs, and tells everyone", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava", name: "Ava" });
    expect((await ava.next("welcome")).desks).toEqual([]);
    const ben = await Client.open(room, { sub: "ben", name: "Ben" });
    await ben.next("welcome");

    ava.send({ t: "desk_claim", seat: DESK });
    expect((await ben.next("desks")).desks).toEqual([{ seat: DESK, userId: "ava", name: "Ava" }]);

    // One desk each: moving lets the first one go.
    ben.messages.length = 0;
    ava.send({ t: "desk_claim", seat: OTHER_DESK });
    expect((await ben.next("desks")).desks).toEqual([{ seat: OTHER_DESK, userId: "ava", name: "Ava" }]);
  });

  it("won't give away someone else's desk, a meeting chair, or any desk to a guest", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    ava.send({ t: "desk_claim", seat: DESK });
    await ava.next("desks");

    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");
    ben.send({ t: "desk_claim", seat: DESK });
    ben.send({ t: "desk_claim", seat: MEETING_CHAIR });
    const guest = await Client.open(room, { sub: "gus", role: "guest" });
    await guest.next("welcome");
    guest.send({ t: "desk_claim", seat: OTHER_DESK });
    await settle();
    expect(ben.messages.some((message) => message.t === "desks")).toBe(false);

    // Nobody else sits at it either.
    const { x, y } = seatTile(DESK, FLOOR);
    ben.send({ t: "sit", seat: DESK, x, y });
    expect((await ben.next("sit_rejected")).seat).toBe(DESK);
  });

  it("puts you by your desk to walk in when you arrive, but not when you come back from a dropped connection", async () => {
    const room = uniqueRoom();
    const first = await Client.open(room, { sub: "ava" });
    await first.next("welcome");
    first.send({ t: "desk_claim", seat: DESK });
    await first.next("desks");
    first.socket.close(1000, "bye");
    await settle();

    const arriving = await Client.open(room, { sub: "ava" }, "&x=10&y=10&arrive=1");
    const welcome = await arriving.next("welcome");
    expect(welcome.self).toMatchObject({ seat: null, ...deskArrival(DESK, FLOOR) });
    expect(welcome.desks).toEqual([{ seat: DESK, userId: "ava", name: "Ava" }]);

    const back = await Client.open(room, { sub: "ava" }, "&x=10&y=10");
    expect((await back.next("welcome")).self).toMatchObject({ seat: null, x: 10, y: 10 });
  });

  it("puts a member without a desk by a free one, and a guest where they asked", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    ava.send({ t: "desk_claim", seat: DESK });
    await ava.next("desks");

    const ben = await Client.open(room, { sub: "ben" }, "&x=10&y=10&arrive=1");
    const at = (await ben.next("welcome")).self;
    const free = DESK_SEATS.filter((seat) => seat !== DESK).map((seat) => deskArrival(seat, FLOOR));
    expect(free).toContainEqual({ x: at.x, y: at.y });

    const gus = await Client.open(room, { sub: "gus", role: "guest" }, "&x=10&y=10&arrive=1");
    expect((await gus.next("welcome")).self).toMatchObject({ x: 10, y: 10 });
  });

  it("frees a desk when its owner leaves the office", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    ava.send({ t: "desk_claim", seat: DESK });
    await ava.next("desks");
    const ben = await Client.open(room, { sub: "ben" });
    await ben.next("welcome");

    await exports.RealtimeAdmin.removeMember(room, "ava");
    expect((await ben.next("desks")).desks).toEqual([]);
  });

  it("doesn't let someone taken out of the office back in on a ticket issued before", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    await exports.RealtimeAdmin.removeMember(room, "ava");

    const open = async (exp: number) => {
      const ticket = await signTicket({ v: 1, room, sub: "ava", name: "Ava", character: "Adam", role: "member", cap: 20, exp }, env.TICKET_SECRET);
      return exports.default.fetch(`https://realtime.tinyfloor.com/rooms/${room}?ticket=${encodeURIComponent(ticket)}`, {
        headers: { Upgrade: "websocket", Origin: ORIGIN },
      });
    };
    // Issued half a minute ago, still unexpired: refused.
    expect((await open(Date.now() + 30_000)).status).toBe(403);
    // Issued now, after it (added back): let in.
    expect((await open(Date.now() + 60_000 + 50)).status).toBe(101);
  });

  it("keeps people's desks through a new layout: a moved desk follows, a removed one gives the nearest free desk", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava", name: "Ava" });
    await ava.next("welcome");
    const desks = CAMPUS_LAYOUT.items.filter((item) => item.item.startsWith("desk-"));
    const [moved, removed] = desks;
    const seatOf = (id: string) => FLOOR.desks[`${id}/front-0`].seat;
    await runInDurableObject(env.ROOM.getByName(room), (_room, state) => {
      const sql = state.storage.sql;
      sql.exec("DELETE FROM desks");
      sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, 'ava', 'Ava', 1)", seatOf(moved.id));
      sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, 'ben', 'Ben', 2)", seatOf(removed.id));
    });
    // The first desk four tiles down, the second gone.
    const layout = {
      ...CAMPUS_LAYOUT,
      items: CAMPUS_LAYOUT.items.filter((item) => item.id !== removed.id).map((item) => (item.id === moved.id ? { ...item, y: item.y + 128 } : item)),
    };
    const floor = layoutFloor(layout, 1);
    const published = await env.ROOM.getByName(room).publishLayout(layout, JSON.stringify(floor), 0);
    expect(published).toEqual({ ok: true, version: 1 });
    const heard = await ava.next("floor");
    expect(heard.version).toBe(1);
    const mine = heard.desks.find((desk) => desk.userId === "ava");
    expect(mine?.seat).toBe(floor.desks[`${moved.id}/front-0`].seat);
    const bens = heard.desks.find((desk) => desk.userId === "ben");
    expect(bens).toBeDefined();
    expect(Object.values(floor.desks).map((desk) => desk.seat)).toContain(bens!.seat);
    expect(bens!.seat).not.toBe(mine!.seat);
    // Published again from the same base: someone else got there first.
    expect(await env.ROOM.getByName(room).publishLayout(layout, JSON.stringify(layoutFloor(layout, 1)), 0)).toEqual({ ok: false, version: 1 });
  });

  it("moves an office's claims from the old floor onto Campus's desks, earliest first, once", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    await runInDurableObject(env.ROOM.getByName(room), (_room, state) => {
      const sql = state.storage.sql;
      // An office as it was on the old floor: every desk claimed, the first ones first.
      sql.exec("DELETE FROM desks");
      OLD_DESKS.forEach((seat, n) => sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, ?, ?, ?)", seat, `user-${n}`, `Person ${n}`, 1000 + n));
      const moved = new Desks(sql, () => FLOOR, true).list();

      // Everyone who can have a desk keeps one, each on a Campus desk, no two on one.
      expect(moved).toHaveLength(Math.min(OLD_DESKS.length, DESK_SEATS.length));
      expect(new Set(moved.map((desk) => desk.seat)).size).toBe(moved.length);
      for (const desk of moved) expect(DESK_SEATS).toContain(desk.seat);
      // The earliest claim got the desk nearest where it was; the latest, when there weren't enough, were let go.
      const nearest = [...DESK_SEATS].sort((a, b) => away(a, onCampus(OLD_DESKS[0])) - away(b, onCampus(OLD_DESKS[0])))[0];
      expect(moved.find((desk) => desk.userId === "user-0")?.seat).toBe(nearest);
      expect(moved.some((desk) => desk.userId === `user-${OLD_DESKS.length - 1}`)).toBe(OLD_DESKS.length <= DESK_SEATS.length);

      // On Campus, the room starting again leaves them where they are.
      expect(new Desks(sql, () => FLOOR).list()).toEqual(moved);
    });
  });

  it("converts an office still on the old floor as its room starts, and only then", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    const stub = env.ROOM.getByName(room);
    await runInDurableObject(stub, (_room, state) => {
      const sql = state.storage.sql;
      // As an office looked before Campus: its floor unsaid, a claim on an old desk, and a decorated old desk.
      sql.exec("DELETE FROM room_state WHERE key IN ('floor', 'floor_since')");
      sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, 'old', 'Old', 1)", OLD_DESKS[0]);
      sql.exec("INSERT INTO pieces (key, desk, change, user_id, changed_at) VALUES ('lpadec/back-0:a', 'lpadec/back-0', '{}', 'old', 1)");
    });
    await runInDurableObject(stub, async (instance) => {
      // A room starts by reading its tables again.
      (instance as unknown as { createTables(): void }).createTables();
    });
    await runInDurableObject(stub, (_room, state) => {
      const sql = state.storage.sql;
      const seat = sql.exec<{ seat: number }>("SELECT seat FROM desks WHERE user_id = 'old'").toArray()[0]?.seat;
      expect(DESK_SEATS).toContain(seat);
      expect(sql.exec("SELECT key FROM pieces").toArray()).toEqual([]);
      expect(sql.exec<{ value: string }>("SELECT value FROM room_state WHERE key = 'floor'").toArray()[0]?.value).toBe(FLOOR.id);
    });
  });

  it("lets anyone in the demo office claim a free desk, and lets it go when they leave", async () => {
    const room = demoCopy();
    const gus = await Client.open(room, { sub: "gus", name: "Gus", role: "guest" });
    await gus.next("welcome");
    const ida = await Client.open(room, { sub: "ida", role: "guest" });
    await ida.next("welcome");

    gus.send({ t: "desk_claim", seat: DESK });
    const [claim] = (await ida.next("desks")).desks;
    expect(claim).toMatchObject({ seat: DESK, userId: "gus", name: "Gus" });
    expect(claim.since).toBeGreaterThan(Date.now() - 60_000);

    ida.messages.length = 0;
    gus.socket.close(1000, "left");
    expect((await ida.next("desks")).desks).toEqual([]);
  });

  it("opens a desk in the demo office to whoever sits at it once every desk is taken and it's been held long enough", async () => {
    const room = demoCopy();
    const ida = await Client.open(room, { sub: "ida", name: "Ida", role: "guest" });
    await ida.next("welcome");
    const now = Date.now();
    // Every desk taken: the first long enough ago, the rest just now.
    await runInDurableObject(env.ROOM.getByName(room), (_room, state) => {
      DESK_SEATS.forEach((seat, n) =>
        state.storage.sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, ?, ?, ?)", seat, `held-${n}`, `Held ${n}`, n === 0 ? now - LOBBY_DESK_HOLD_MS - 1000 : now),
      );
    });

    // A desk held only a moment: nobody else sits there, or claims it.
    const fresh = seatTile(OTHER_DESK);
    ida.send({ t: "sit", seat: OTHER_DESK, x: fresh.x, y: fresh.y });
    expect((await ida.next("sit_rejected")).seat).toBe(OTHER_DESK);
    await pace();
    ida.send({ t: "desk_claim", seat: OTHER_DESK });
    // Held long enough, with none free: claimed from its chair, and its holder lets go.
    await pace();
    const old = seatTile(DESK);
    ida.send({ t: "sit", seat: DESK, x: old.x, y: old.y });
    await pace();
    ida.send({ t: "desk_claim", seat: DESK });
    const { desks } = await ida.next("desks");
    expect(desks.find((desk) => desk.seat === DESK)?.userId).toBe("ida");
    expect(desks.find((desk) => desk.seat === OTHER_DESK)?.userId).toBe("held-1");
    expect(desks.some((desk) => desk.userId === "held-0")).toBe(false);
  });

  it("keeps offices' desks their owners', however long they've had them", async () => {
    const room = uniqueRoom();
    const ava = await Client.open(room, { sub: "ava" });
    await ava.next("welcome");
    await runInDurableObject(env.ROOM.getByName(room), (_room, state) => {
      DESK_SEATS.forEach((seat, n) => state.storage.sql.exec("INSERT INTO desks (seat, user_id, name, claimed_at) VALUES (?, ?, ?, 1)", seat, `held-${n}`, `Held ${n}`));
    });
    const { x, y } = seatTile(DESK);
    ava.send({ t: "sit", seat: DESK, x, y });
    expect((await ava.next("sit_rejected")).seat).toBe(DESK);
  });

  it("puts each change to a demo office desk back by itself, one at a time, for everyone watching", async () => {
    const room = demoCopy();
    const gus = await Client.open(room, { sub: "gus", role: "guest" });
    await gus.next("welcome");
    const ida = await Client.open(room, { sub: "ida", role: "guest" });
    await ida.next("welcome");
    gus.send({ t: "desk_claim", seat: DESK });
    await ida.next("desks");

    // Two changes to Gus's desk, the first made long enough ago.
    const desk = deskOfSeat(DESK)!;
    const spots = FLOOR.desks[desk].spots;
    const item = (spot: (typeof spots)[number]) => Object.keys(FLOOR.things).find((one) => fitsIn(desk, spot, one))!;
    const [first, second] = spots.map((spot) => ({ key: spotKey(desk, spot.id), change: { item: item(spot) } }));
    for (const one of [first, second]) {
      await pace();
      gus.send({ t: "piece", ...one });
      await ida.next("piece");
      ida.messages.length = 0;
    }
    const stub = env.ROOM.getByName(room);
    await runInDurableObject(stub, (_room, state) => {
      state.storage.sql.exec("UPDATE pieces SET changed_at = ? WHERE key = ?", Date.now() - LOBBY_PIECE_MS - 1000, first.key);
      state.storage.sql.exec("DELETE FROM room_state WHERE key = 'wake_at'");
    });

    // Gus leaving doesn't put them back; time does, one change at a time, and Ida sees it go.
    gus.socket.close(1000, "left");
    await ida.next("desks");
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const back = await ida.next("piece");
    expect(back).toMatchObject({ key: first.key, change: null });
    expect(ida.messages.filter((message): message is Extract<ServerMessage, { t: "piece" }> => message.t === "piece").map((one) => one.key)).toEqual([first.key]);
    const later = await Client.open(room, { sub: "kai", role: "guest" });
    expect((await later.next("welcome")).pieces).toEqual({ [second.key]: second.change });
  });

});
