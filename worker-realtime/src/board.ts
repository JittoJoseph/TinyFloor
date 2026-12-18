import { DurableObject } from "cloudflare:workers";
import {
  BOARD_COLORS,
  BOARD_MAX_INK_POINTS,
  BOARD_MAX_SHAPES,
  BOARD_PUSH_OPS,
  BOARD_SIZES,
  FIXED_FIELDS,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  REVOKED_FOR_MS,
  applySet,
  checkShape,
  isBoardDoc,
  issuedBefore,
  type BoardClientMessage,
  type BoardDoc,
  type BoardOp,
  type BoardPerson,
  type BoardServerMessage,
  type BoardShape,
  type LiveStroke,
  type ShapeId,
  isFace,
} from "shared-protocol";
import { ROOM_HEADER, TICKET_HEADER, readTicket } from "./headers";

/** Where someone taken out of the office lately is remembered, by person (issuedBefore). */
const revokedKey = (userId: string) => `revoked:${userId}`;
/** Which room and board this is, kept once the last person leaves, for the room to be told when it's let go (alarm). */
const WHERE_KEY = "where";

/** Most messages a second from one page: points and cursor moves go out about twenty times a second each. */
const MESSAGES_PER_SECOND = 80;
/** Most pushes a second; past this the page is sent away to reconnect and send again. */
const PUSHES_PER_SECOND = 30;
/** How much of the board one hello or shapes message carries, in characters of JSON. */
const CHUNK = 400_000;
/** Most people at one board. */
const MOST_PEOPLE = 50;
/** How many deletions are remembered, for pages catching up: one further back than that is sent the whole board. */
const MOST_GONE = 10_000;
/**
 * A call's or a meeting's board nobody has opened for this long is deleted,
 * like chat history on the Free plan; an office's board is the office's, and
 * stays as long as the office does.
 */
const UNUSED_FOR_MS = 90 * 24 * 60 * 60 * 1000;

const enum CloseCode {
  SlowDown = 4008,
  Revoked = 4003,
  Gone = 4004,
}

interface Seat {
  room: string;
  doc: BoardDoc;
  person: BoardPerson;
  second: number;
  messages: number;
  pushes: number;
}

/**
 * One board (shared-protocol board.ts): its shapes in this object's own
 * SQLite, and the people drawing on it, each on a connection of their own that
 * is open only while the board is. Kept apart from the room, so a crowd
 * scribbling never holds up anyone's walking, calls or chat.
 *
 * It keeps the true copy and applies each push whole, in the order they
 * arrive; the page that sent it is told it's kept, everyone else is sent the
 * changes. Strokes being drawn and pointers are only passed on.
 */
export class Board extends DurableObject<Env> {
  /** The shapes, read once from SQLite when the object wakes. */
  private cache: Map<ShapeId, BoardShape> | null = null;
  private readonly seats = new WeakMap<WebSocket, Seat>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    this.createTables();
  }

  /**
   * Each shape with the clock it last changed at, and each deletion with its
   * clock, so a page can be sent only what changed since it last looked. The
   * clock moves on once for every push kept.
   */
  private createTables(): void {
    const sql = this.ctx.storage.sql;
    sql.exec("DROP TABLE IF EXISTS shapes");
    sql.exec("CREATE TABLE IF NOT EXISTS board_shapes (id TEXT PRIMARY KEY, data TEXT NOT NULL, clock INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS board_gone (id TEXT PRIMARY KEY, clock INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS board_gone_clock ON board_gone (clock)");
    sql.exec("CREATE TABLE IF NOT EXISTS board_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)");
    sql.exec("INSERT OR IGNORE INTO board_meta (key, value) VALUES ('clock', 0), ('gone_from', 0)");
  }

  private meta(key: "clock" | "gone_from"): number {
    return this.ctx.storage.sql.exec<{ value: number }>("SELECT value FROM board_meta WHERE key = ?", key).one().value;
  }

  async fetch(request: Request): Promise<Response> {
    const ticket = readTicket(request.headers.get(TICKET_HEADER));
    const where = request.headers.get(ROOM_HEADER)?.match(/^board:([a-z0-9-]{1,64}):(.+)$/);
    if (!ticket || !where || !isBoardDoc(where[2])) return new Response("Unauthorized", { status: 401 });
    const room = where[1];
    const doc = where[2];
    const since = Number(new URL(request.url).searchParams.get("since") ?? 0);
    // Taken out of the office a moment ago: a ticket they had from before still has up to a minute, and isn't let in.
    if (issuedBefore(ticket, await this.revokedAt(ticket.sub))) return new Response("Forbidden", { status: 403 });

    const { 0: client, 1: server } = new WebSocketPair();
    if (this.ctx.getWebSockets().length >= MOST_PEOPLE) {
      server.accept();
      server.close(CloseCode.Gone, "board_full");
      return new Response(null, { status: 101, webSocket: client });
    }

    const person: BoardPerson = { id: ticket.sub, name: ticket.name, character: ticket.character, face: isFace(ticket.face) ? ticket.face : "" };
    const here = this.people().some((one) => one.id === person.id);
    const seat: Seat = { room, doc, person, second: 0, messages: 0, pushes: 0 };
    this.ctx.acceptWebSocket(server, [person.id]);
    // In use: not one to let go of.
    await this.ctx.storage.deleteAlarm();
    this.keep(server, seat);

    this.hello(server, person.id, Number.isSafeInteger(since) && since > 0 ? since : 0);
    if (!here) {
      this.broadcast({ t: "joined", person }, server);
      this.tellRoom(room, doc);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const seat = this.seatOf(socket);
    const second = Math.floor(Date.now() / 1000);
    if (second !== seat.second) {
      seat.second = second;
      seat.messages = 0;
      seat.pushes = 0;
    }
    if (++seat.messages > MESSAGES_PER_SECOND) return;

    let message: BoardClientMessage;
    try {
      message = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return send(socket, { t: "error", code: "bad_message" });
    }

    switch (message?.t) {
      case "push": {
        if (++seat.pushes > PUSHES_PER_SECOND) {
          // Its changes aren't lost: the page sends whatever wasn't kept again when it's back.
          socket.close(CloseCode.SlowDown, "slow_down");
          return;
        }
        if (typeof message.n !== "number" || !Array.isArray(message.ops) || message.ops.length > BOARD_PUSH_OPS) {
          return send(socket, { t: "error", code: "bad_message" });
        }
        const { kept, fix, full, clock } = this.apply(message.ops, seat.person.id);
        send(socket, { t: "ack", n: message.n, clock, ...(fix.length ? { fix } : {}) });
        if (kept.length) this.broadcast({ t: "ops", by: seat.person.id, ops: kept, clock }, socket);
        if (full) send(socket, { t: "error", code: "full" });
        return;
      }
      case "live": {
        const live = cleanLive(message);
        if (live) this.broadcast({ t: "live", by: seat.person.id, ...live }, socket);
        return;
      }
      case "cursor": {
        const { x, y } = message;
        const off = x === null && y === null;
        const on = typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y);
        if (off || on) this.broadcast({ t: "cursor", by: seat.person.id, x, y }, socket);
        return;
      }
      default:
        send(socket, { t: "error", code: "bad_message" });
    }
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    this.leave(socket);
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    this.leave(socket);
  }

  /** Someone was taken out of the office: off this board too, and kept off with a ticket from before (fetch). */
  async disconnect(userId: string): Promise<void> {
    await this.ctx.storage.put(revokedKey(userId), Date.now());
    for (const socket of this.ctx.getWebSockets(userId)) {
      const seat = this.seatOf(socket);
      try {
        socket.close(CloseCode.Revoked, "access_revoked");
      } catch {
        // Already gone.
      }
      this.left(socket, seat);
    }
  }

  /** When someone was taken out of the office, if lately (within REVOKED_FOR_MS); older records are let go. */
  private async revokedAt(userId: string): Promise<number | undefined> {
    const at = await this.ctx.storage.get<number>(revokedKey(userId));
    if (at === undefined) return undefined;
    if (Date.now() - at > REVOKED_FOR_MS) {
      await this.ctx.storage.delete(revokedKey(userId));
      return undefined;
    }
    return at;
  }

  /** The office or the meeting this board belonged to is gone: everyone off, and every shape with it. */
  async forget(): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(CloseCode.Gone, "board_gone");
      } catch {
        // Already gone.
      }
    }
    // The clock runs on past it: a page with a copy from before asks for what changed since a time this
    // board has forgotten, and is given the whole board, which is now nothing, instead of nothing new.
    const clock = this.meta("clock") + 1;
    await this.ctx.storage.deleteAll();
    this.cache = null;
    this.createTables();
    this.ctx.storage.sql.exec("UPDATE board_meta SET value = ? WHERE key IN ('clock', 'gone_from')", clock);
  }

  /**
   * The board for a page arriving: everything, or, for a page that has a copy
   * as of `since` and deletions that far back are still remembered, just what
   * changed after it. In parts small enough to send.
   */
  private hello(socket: WebSocket, you: string, since: number): void {
    const clock = this.meta("clock");
    const sql = this.ctx.storage.sql;
    const full = !since || since > clock || since < this.meta("gone_from");
    const shapes = full
      ? [...this.shapes().values()]
      : sql.exec<{ data: string }>("SELECT data FROM board_shapes WHERE clock > ?", since).toArray().map((row) => JSON.parse(row.data) as BoardShape);
    const deleted = full ? [] : sql.exec<{ id: string }>("SELECT id FROM board_gone WHERE clock > ?", since).toArray().map((row) => row.id as ShapeId);
    const people = this.people();
    let part: BoardShape[] = [];
    let size = 0;
    let first = true;
    const flush = (done: boolean) => {
      send(socket, first ? { t: "hello", you, people, clock, full, shapes: part, deleted, done } : { t: "shapes", shapes: part, done });
      first = false;
      part = [];
      size = 0;
    };
    for (const shape of shapes) {
      part.push(shape);
      size += shape.kind === "ink" ? shape.points.length + 160 : 200;
      if (size > CHUNK) flush(false);
    }
    flush(true);
  }

  /**
   * One push, kept whole, at the next clock: every change that is a change to
   * make. A shape that isn't one, a change to a shape already gone, a new
   * shape on a full board: each is left out, the rest kept, and what was left
   * out goes back to the page that sent it as it really is (`fix`), so its
   * screen doesn't keep something nobody else has. What was kept is what
   * everyone else is sent, so their copies stay the same as this one.
   */
  private apply(ops: unknown[], by: string): { kept: BoardOp[]; fix: BoardOp[]; full: boolean; clock: number } {
    const shapes = this.shapes();
    const sql = this.ctx.storage.sql;
    const kept: BoardOp[] = [];
    const fix: BoardOp[] = [];
    let full = false;
    let clock = this.meta("clock");
    /** Whatever this change was meant to be, the shape as the board has it now. */
    const truth = (id: unknown) => {
      if (typeof id !== "string") return;
      const shape = shapes.get(id as ShapeId);
      fix.push(shape ? { o: "put", shape } : { o: "del", id: id as ShapeId });
    };
    this.ctx.storage.transactionSync(() => {
      clock += 1;
      for (const raw of ops) {
        const op = raw as BoardOp;
        if (op?.o === "put") {
          const shape = checkShape(op.shape);
          if (!shape) {
            truth((op.shape as { id?: unknown } | undefined)?.id);
            continue;
          }
          if (!shapes.has(shape.id) && shapes.size >= BOARD_MAX_SHAPES) {
            full = true;
            truth(shape.id);
            continue;
          }
          // A shape stays whoever added it's; a new one is the sender's, whatever it says.
          const next = { ...shape, by: shapes.get(shape.id)?.by ?? by };
          shapes.set(next.id, next);
          sql.exec(
            "INSERT INTO board_shapes (id, data, clock) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, clock = excluded.clock",
            next.id,
            JSON.stringify(next),
            clock,
          );
          sql.exec("DELETE FROM board_gone WHERE id = ?", next.id);
          kept.push({ o: "put", shape: next });
          if (next.by !== shape.by) fix.push({ o: "put", shape: next });
        } else if (op?.o === "set") {
          const existing = typeof op.id === "string" ? shapes.get(op.id) : undefined;
          const next = existing && op.fields && typeof op.fields === "object" ? applySet(existing, op.fields) : null;
          if (!next) {
            truth(op?.id);
            continue;
          }
          shapes.set(next.id, next);
          sql.exec("UPDATE board_shapes SET data = ?, clock = ? WHERE id = ?", JSON.stringify(next), clock, next.id);
          // Passed on as kept: only fields the shape has, as they now are.
          const fields = Object.fromEntries(
            Object.keys(op.fields)
              .filter((key) => key in next && !(FIXED_FIELDS as readonly string[]).includes(key))
              .map((key) => [key, next[key as keyof BoardShape]]),
          ) as Partial<BoardShape>;
          kept.push({ o: "set", id: next.id, fields });
        } else if (op?.o === "del") {
          // Already gone is gone: nothing to correct.
          if (typeof op.id !== "string" || !shapes.delete(op.id)) continue;
          sql.exec("DELETE FROM board_shapes WHERE id = ?", op.id);
          sql.exec("INSERT INTO board_gone (id, clock) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET clock = excluded.clock", op.id, clock);
          kept.push({ o: "del", id: op.id });
        }
      }
      if (!kept.length) {
        clock -= 1;
        return;
      }
      sql.exec("UPDATE board_meta SET value = ? WHERE key = 'clock'", clock);
      this.forgetOldDeletions();
    });
    return { kept, fix, full, clock };
  }

  /** Deletions past the most remembered go, oldest first; a page with a copy older than what's left is sent the whole board. */
  private forgetOldDeletions(): void {
    const sql = this.ctx.storage.sql;
    const count = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM board_gone").one().n;
    if (count <= MOST_GONE) return;
    const cut = sql.exec<{ clock: number }>("SELECT clock FROM board_gone ORDER BY clock LIMIT 1 OFFSET ?", count - MOST_GONE).one().clock;
    sql.exec("DELETE FROM board_gone WHERE clock < ?", cut);
    sql.exec("UPDATE board_meta SET value = ? WHERE key = 'gone_from'", cut);
  }

  private shapes(): Map<ShapeId, BoardShape> {
    if (this.cache) return this.cache;
    const shapes = new Map<ShapeId, BoardShape>();
    for (const row of this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM board_shapes")) {
      const shape = JSON.parse(row.data) as BoardShape;
      shapes.set(shape.id, shape);
    }
    this.cache = shapes;
    return shapes;
  }

  /** Everyone at the board, once each (one person can have it open in two tabs). */
  private people(except?: WebSocket): BoardPerson[] {
    const seen = new Map<string, BoardPerson>();
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      const { person } = this.seatOf(socket);
      seen.set(person.id, person);
    }
    return [...seen.values()];
  }

  private leave(socket: WebSocket): void {
    const seat = this.seatOf(socket);
    this.left(socket, seat);
  }

  /** Gone from the board: told to the others once their last tab with it closes, and to the room. */
  private left(socket: WebSocket, seat: Seat): void {
    if (this.people(socket).some((one) => one.id === seat.person.id)) return;
    this.broadcast({ t: "left", id: seat.person.id }, socket);
    this.tellRoom(seat.room, seat.doc, socket);
    // The last one out of a call's or a meeting's board: it's kept for a while in case they come back to it.
    if (seat.doc !== "office" && !this.people(socket).length) {
      // Remembered for when the time comes: the room is told it's gone, so its list of boards doesn't only grow.
      this.ctx.waitUntil(this.ctx.storage.put(WHERE_KEY, { room: seat.room, doc: seat.doc }));
      this.ctx.waitUntil(this.ctx.storage.setAlarm(Date.now() + UNUSED_FOR_MS));
    }
  }

  /** Nobody has opened this board in UNUSED_FOR_MS: it goes, shapes and all. */
  async alarm(): Promise<void> {
    if (this.ctx.getWebSockets().length) return;
    const where = await this.ctx.storage.get<{ room: string; doc: BoardDoc }>(WHERE_KEY);
    await this.forget();
    if (where) {
      await this.env.ROOM.getByName(where.room)
        .boardGone(where.doc)
        .catch(() => {});
    }
  }

  /** The room shows who is at its boards (on the floor, in a meeting): it's told whenever that changes. */
  private tellRoom(room: string, doc: BoardDoc, except?: WebSocket): void {
    const ids = this.people(except).map((person) => person.id);
    this.ctx.waitUntil(
      this.env.ROOM.getByName(room)
        .boardPeople(doc, ids)
        .catch(() => {}),
    );
  }

  private seatOf(socket: WebSocket): Seat {
    let seat = this.seats.get(socket);
    if (!seat) {
      seat = socket.deserializeAttachment() as Seat;
      this.seats.set(socket, seat);
    }
    return seat;
  }

  private keep(socket: WebSocket, seat: Seat): void {
    this.seats.set(socket, seat);
    socket.serializeAttachment(seat);
  }

  private broadcast(message: BoardServerMessage, except?: WebSocket): void {
    const text = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      try {
        socket.send(text);
      } catch {
        // Closing; its close event tidies up.
      }
    }
  }
}

/** Points of a stroke being drawn, as a page sent them, or null when they aren't. */
function cleanLive(message: LiveStroke): LiveStroke | null {
  const { id, color, size, marker, pen, points, end } = message;
  if (typeof id !== "string" || !/^shape:[\w-]{4,40}$/.test(id)) return null;
  if (!BOARD_COLORS.includes(color) || !BOARD_SIZES.includes(size) || typeof marker !== "boolean" || typeof pen !== "boolean") return null;
  if (!Array.isArray(points) || points.length % (pen ? 3 : 2) || points.length > BOARD_MAX_INK_POINTS * 3) return null;
  if (!points.every((value) => typeof value === "number" && Number.isFinite(value))) return null;
  return { id: id as ShapeId, color, size, marker, pen, points, ...(end ? { end: true as const } : {}) };
}

function send(socket: WebSocket, message: BoardServerMessage): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // Closing.
  }
}
