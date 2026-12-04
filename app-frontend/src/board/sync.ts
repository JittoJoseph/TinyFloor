import { atom, type Atom } from "@tldraw/state";
import {
  BOARD_PUSH_CHARS,
  BOARD_MAX_INK_POINTS,
  BOARD_MAX_SHAPES,
  BOARD_PUSH_OPS,
  BOARD_SEND_ALONE_MS,
  BOARD_SEND_MS,
  applySet,
  checkShape,
  type BoardClientMessage,
  type BoardOp,
  type BoardPerson,
  type BoardServerMessage,
  type BoardShape,
  type LiveStroke,
  type ShapeId,
} from "shared-protocol/board";
import { HEARTBEAT_PING, HEARTBEAT_PONG } from "shared-protocol/messages";
import type { BoardStore, Shape } from "./model";

/** A board as this browser keeps it: the shapes, and the board's clock they're as of. */
export interface CachedBoard {
  clock: number;
  shapes: BoardShape[];
}

/** Where this browser keeps its copy of a board (board/cache.ts), and how it's read and written. */
export interface BoardCache {
  key: string;
  read: (key: string) => Promise<CachedBoard | null>;
  write: (key: string, board: CachedBoard) => Promise<void>;
}

/** How the connection to the board is. `denied`: it isn't yours to open (a meeting you've left). */
export type SyncStatus = "connecting" | "open" | "offline" | "denied";

/** Someone else's stroke as it's being drawn. */
export interface RemoteLive extends Omit<LiveStroke, "end"> {
  by: string;
  /** The pen lifted: kept until the finished stroke lands, so there's no gap between. */
  ended: number | null;
  /** When its last points came: a stroke whose points stop coming (its page went) is let go. */
  at: number;
}

export interface Cursor {
  x: number;
  y: number;
  at: number;
}

/** A pointer that hasn't moved for this long is let go of on screen. */
const CURSOR_IDLE_MS = 12_000;
/** How long a lifted stroke waits for its shape before it's let go anyway. */
const LIVE_GRACE_MS = 1500;
/** A stroke still being drawn whose points stopped coming this long ago: its page went without lifting the pen. */
const LIVE_IDLE_MS = 8000;
/** Strokes one person can be drawing at once, as far as this page keeps (fingers on a screen), and points kept of one. */
const LIVE_PER_PERSON = 5;
const LIVE_MOST_POINTS = BOARD_MAX_INK_POINTS * 3;
/** How often strokes and pointers left behind are looked for, while there are any. */
const TIDY_MS = 2000;
const PING_MS = 20_000;
/** Heard nothing for this long: the connection is taken as gone and made again. */
const SILENT_MS = 45_000;
const RETRY_MS = [500, 1500, 4000, 10_000, 20_000];
/** How long after the last change the board's copy in this browser is brought up to date. */
const CACHE_AFTER_MS = 1500;
/**
 * How long this browser's copy waits for the board's own before it's shown: it
 * usually answers sooner, and then what was erased meanwhile never flashes up.
 */
const CACHE_SHOWN_AFTER_MS = 500;
/** What the board says is taken in once a frame; in a tab in the background, at least this often. */
const APPLY_FALLBACK_MS = 100;

/** What the board has said, waiting for the next frame to be taken in. */
type Incoming =
  | { t: "load"; full: boolean; clock: number; shapes: BoardShape[]; deleted: ShapeId[] }
  | Extract<BoardServerMessage, { t: "ops" | "ack" }>;

const idOf = (op: BoardOp) => (op.o === "put" ? op.shape.id : op.id);

/**
 * Keeps a board's store the same as everyone else's, through the board's own
 * object (worker-realtime board.ts). The same model as tldraw's sync: the
 * board's copy is the truth, and yours is the truth with your changes that
 * it hasn't confirmed yet laid on top.
 *
 * - **Your changes show at once.** They go into the store as you make them,
 *   and are sent in batches: every BOARD_SEND_MS with others at the board,
 *   every BOARD_SEND_ALONE_MS alone (and at once when the board or the page
 *   closes). A drag is merged into one change; a push stays well under what a
 *   connection carries.
 * - **Everyone ends up the same.** What others change is taken in once a
 *   frame, however many messages came, and yours put back on top, as the
 *   board will have done: it applies in the order things reach it, and yours
 *   reach it after. A change the board couldn't keep comes back as the board
 *   has it, so nothing lingers on your screen alone.
 * - **Coming back costs what changed.** The board counts a clock; this
 *   remembers the last it saw, with its copy in the browser, and asks only for
 *   what changed after it. Every change can be applied twice to the same
 *   effect, so whatever wasn't confirmed before a drop is simply sent again.
 */
/** Told what kinds of shape each change of yours added, and how many it took away (BoardView counts them for analytics). */
let yours: ((added: string[], removed: number) => void) | null = null;
export function countYourChanges(count: ((added: string[], removed: number) => void) | null) {
  yours = count;
}

export class BoardSync {
  readonly status: Atom<SyncStatus> = atom("board status", "connecting");
  readonly people: Atom<BoardPerson[]> = atom("board people", []);
  /** You, as the board knows you: first in its list of who's on it. */
  readonly self: Atom<BoardPerson | null> = atom("board self", null);
  /**
   * The board has as many shapes as it holds: what you add isn't kept, but
   * everything else (moving, editing, taking off, which makes room) still goes.
   */
  readonly full: Atom<boolean> = atom("board full", false);
  /** Strokes being drawn by others, and where their pointers are: drawn above the board every frame they change. */
  readonly live = new Map<string, RemoteLive>();
  readonly cursors = new Map<string, Cursor>();
  /** Bumped whenever `live` or `cursors` change. */
  readonly motion: Atom<number> = atom("board motion", 0);
  /** The board has been shown as it is at least once (from this browser's copy or the board's own): for framing it on opening. */
  readonly ready: Atom<boolean> = atom("board ready", false);
  you = "";

  private socket: WebSocket | null = null;
  /** Your changes not sent yet, merged as they come (a drag is one change, not hundreds). */
  private pending: BoardOp[] = [];
  /** Sent and not yet confirmed, by push number. */
  private inflight: { n: number; ops: BoardOp[] }[] = [];
  private next = 1;
  /** The board's clock this store is as of (your unconfirmed changes aside). */
  private clock = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private outgoingLive = new Map<ShapeId, LiveStroke>();
  private outgoingCursor: { x: number | null; y: number | null } | null = null;
  private receiving: Extract<Incoming, { t: "load" }> | null = null;
  private incoming: Incoming[] = [];
  private applyFrame = 0;
  private applyTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private tidyTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private heardAt = 0;
  /** Counts starts and stops: a ticket that arrives after a stop is let go. */
  private run = 0;
  private unlisten: (() => void) | null = null;
  private unhook: (() => void) | null = null;

  private readonly store: BoardStore;
  /** Where to connect, with a fresh ticket from the room; null when the board isn't ours to open. */
  private readonly connectTo: () => Promise<string | null>;
  /** Where this browser keeps its copy of the board, if it does. */
  private readonly cache: BoardCache | null;
  private cacheTimer: ReturnType<typeof setTimeout> | null = null;
  private unlistenCache: (() => void) | null = null;
  /** The board's own copy has arrived at least once: a copy from this browser, slower to read, mustn't land over it. */
  private heard = false;
  /** This browser's copy, read but not shown yet (CACHE_SHOWN_AFTER_MS): what changed since it lands on it when the board answers. */
  private held: Shape[] | null = null;
  private heldTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly onLeave = () => {
    if (document.visibilityState === "hidden") this.flush();
  };

  constructor(store: BoardStore, connectTo: () => Promise<string | null>, cache: BoardCache | null = null) {
    this.store = store;
    this.connectTo = connectTo;
    this.cache = cache;
  }

  /** Connects, and keeps connecting; your changes are sent from now on. */
  start() {
    if (this.unlisten) return;
    this.stopped = false;
    this.attempts = 0;
    this.unlisten = this.store.listen(
      ({ changes }) => {
        yours?.(
          Object.values(changes.added).map((shape) => {
            const { kind, marker } = shape as { kind?: string; marker?: boolean };
            return kind === "ink" ? (marker ? "marker" : "pen") : (kind ?? "other");
          }),
          Object.keys(changes.removed).length,
        );
        for (const shape of Object.values(changes.added)) this.queue({ o: "put", shape: strip(shape) });
        for (const [from, to] of Object.values(changes.updated)) {
          const fields = changed(from, to);
          if (fields) this.queue({ o: "set", id: to.id, fields });
        }
        for (const shape of Object.values(changes.removed)) this.queue({ o: "del", id: shape.id });
        this.schedule();
      },
      { source: "user", scope: "document" },
    );
    // The store tells its listeners once a frame, and a tab in the background has no frames: a change made
    // just before the tab was hidden would wait there. So every change of yours sets the batch going, and the
    // batch asks the store for what it has (flush), frames or not.
    this.unhook = this.store.sideEffects.registerOperationCompleteHandler((source) => {
      if (source === "user") this.schedule();
    });
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onLeave);
      window.addEventListener("pagehide", this.onLeave);
    }
    if (this.cache) {
      // Only for this start: stopped and started again meanwhile, the later start opens its own.
      const run = this.run;
      void this.fromCache().then(() => {
        if (!this.stopped && run === this.run) void this.open();
      });
      this.unlistenCache = this.store.listen(
        () => {
          if (this.cacheTimer) clearTimeout(this.cacheTimer);
          this.cacheTimer = setTimeout(() => this.saveCache(), CACHE_AFTER_MS);
        },
        { source: "all", scope: "document" },
      );
    } else {
      void this.open();
    }
  }

  stop() {
    this.flush();
    if (this.cacheTimer) this.saveCache();
    this.unlistenCache?.();
    this.unlistenCache = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onLeave);
      window.removeEventListener("pagehide", this.onLeave);
    }
    this.stopped = true;
    this.run++;
    this.unlisten?.();
    this.unlisten = null;
    this.unhook?.();
    this.unhook = null;
    this.release();
    const socket = this.socket;
    if (socket && socket.readyState === WebSocket.CONNECTING) {
      // Closed while it's still being made, the server never hears it go and
      // keeps you at the board: it's let open first, then closed properly.
      socket.onopen = () => socket.close(1000, "closed");
      socket.onmessage = socket.onclose = null;
    } else socket?.close(1000, "closed");
    this.socket = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.heldTimer) clearTimeout(this.heldTimer);
    this.heldTimer = null;
    this.held = null;
    if (this.tidyTimer) clearTimeout(this.tidyTimer);
    this.tidyTimer = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.applyTimer) clearTimeout(this.applyTimer);
    if (this.applyFrame && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(this.applyFrame);
    this.retryTimer = this.timer = this.applyTimer = null;
    this.applyFrame = 0;
  }

  /** Whether everything you've done has reached the board. */
  get settled() {
    return !this.pending.length && !this.inflight.length;
  }

  /** Whether anyone else is at the board: nobody to show strokes being drawn or pointers to otherwise. */
  private get together() {
    return this.people.get().length > 0;
  }

  /** Points of the stroke you're drawing, sent with the next batch. */
  sendLive(stroke: LiveStroke) {
    if (!this.together) return;
    const queued = this.outgoingLive.get(stroke.id);
    if (queued) {
      queued.points.push(...stroke.points);
      if (stroke.end) queued.end = true;
    } else {
      this.outgoingLive.set(stroke.id, { ...stroke, points: [...stroke.points] });
    }
    this.schedule();
  }

  sendCursor(x: number | null, y: number | null) {
    if (!this.together) return;
    this.outgoingCursor = { x, y };
    this.schedule();
  }

  // The browser's copy.

  /** The board as this browser last saw it, shown at once while its own copy is on the way. */
  private async fromCache() {
    const cache = this.cache;
    if (!cache) return;
    let kept: CachedBoard | null = null;
    try {
      kept = await cache.read(cache.key);
    } catch {
      // No copy to show: the board's own comes whole.
    }
    if (!kept || !Array.isArray(kept.shapes) || typeof kept.clock !== "number" || this.heard || this.stopped) return;
    this.held = kept.shapes.map((shape) => checkShape(shape)).filter((shape): shape is BoardShape => !!shape) as Shape[];
    // Asked for only what changed since, so the copy has to be there for it to land on.
    this.clock = kept.clock;
    this.heldTimer = setTimeout(() => this.showHeld(), CACHE_SHOWN_AFTER_MS);
  }

  /** The board is slow to answer: this browser's copy is shown meanwhile. */
  private showHeld() {
    this.heldTimer = null;
    const held = this.held;
    if (!held || this.heard || this.stopped) return;
    this.held = null;
    this.store.mergeRemoteChanges(() => {
      this.store.put(held);
      for (const op of this.pending) applyOp(this.store, op);
    });
    this.ready.set(true);
  }

  /**
   * The board's copy as of its clock, kept only once everything you did is
   * confirmed: a copy with changes the board never got would show them next
   * time as if it had. Until then it waits and tries again.
   */
  private saveCache() {
    const cache = this.cache;
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    this.cacheTimer = null;
    if (!cache || !this.heard) return;
    if (this.unlisten) this.store._flushHistory();
    if (!this.settled) {
      if (!this.stopped) this.cacheTimer = setTimeout(() => this.saveCache(), CACHE_AFTER_MS);
      return;
    }
    const shapes = this.store.allRecords().map((shape) => ({ ...shape }) as BoardShape);
    void cache.write(cache.key, { clock: this.clock, shapes }).catch(() => {});
  }

  // Sending.

  private queue(op: BoardOp) {
    // Merged into what's waiting for the same shape, so a drag sends where it ended, not every step.
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const waiting = this.pending[i];
      if (idOf(waiting) !== idOf(op)) continue;
      if (op.o === "set" && waiting.o === "put") {
        const merged = applySet(waiting.shape, op.fields);
        if (merged) this.pending[i] = { o: "put", shape: merged };
        return;
      }
      if (op.o === "set" && waiting.o === "set") {
        this.pending[i] = { o: "set", id: op.id, fields: { ...waiting.fields, ...op.fields } as Partial<BoardShape> };
        return;
      }
      if (op.o === "del" && waiting.o === "put" && !this.inflight.some((push) => push.ops.some((one) => one.o === "put" && one.shape.id === op.id))) {
        // Added and taken off before it was sent: nobody needs to hear of it.
        this.pending.splice(i, 1);
        return;
      }
      if (op.o !== "put") this.pending.splice(i, 1);
      break;
    }
    this.pending.push(op);
  }

  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.flush();
      },
      this.together ? BOARD_SEND_MS : BOARD_SEND_ALONE_MS,
    );
  }

  private flush() {
    // What the store hasn't told its listeners yet (it waits for a frame), told now: into `pending`.
    if (this.unlisten) this.store._flushHistory();
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.status.get() !== "open") {
      this.outgoingLive.clear();
      this.outgoingCursor = null;
      return;
    }
    // In pushes small enough for a connection to carry: a pasted board or a big undo goes in several.
    while (this.pending.length) {
      const ops: BoardOp[] = [];
      let chars = 0;
      while (this.pending.length && ops.length < BOARD_PUSH_OPS) {
        const size = JSON.stringify(this.pending[0]).length;
        if (ops.length && chars + size > BOARD_PUSH_CHARS) break;
        ops.push(this.pending.shift()!);
        chars += size;
      }
      const n = this.next++;
      this.inflight.push({ n, ops });
      this.send({ t: "push", n, ops });
    }
    for (const stroke of this.outgoingLive.values()) this.send({ t: "live", ...stroke });
    this.outgoingLive.clear();
    if (this.outgoingCursor) {
      const { x, y } = this.outgoingCursor;
      this.send(x === null || y === null ? { t: "cursor", x: null, y: null } : { t: "cursor", x, y });
      this.outgoingCursor = null;
    }
  }

  private send(message: BoardClientMessage) {
    this.socket?.send(JSON.stringify(message));
  }

  // The connection.

  private async open() {
    if (this.stopped || this.socket) return;
    const run = this.run;
    this.status.set(this.attempts ? "offline" : "connecting");
    let url: string | null;
    try {
      url = await this.connectTo();
    } catch {
      if (run === this.run) this.retry();
      return;
    }
    // Stopped (and maybe started again) while the ticket came: this answer is for a connection that's gone.
    // Or another connection was made meanwhile: one is all there may be, or the other is left open, unseen.
    if (this.stopped || run !== this.run || this.socket) return;
    // Refused on the way back to a board you were at: the call's other half isn't back on the floor yet (after a
    // restart, say). Asked again; once the call or meeting is really over, the board is closed and this stops.
    if (!url) return this.heard ? this.retry() : this.status.set("denied");

    // Asked for what changed since the clock this store is as of; nothing to go on, the whole board.
    const socket = new WebSocket(this.clock ? `${url}&since=${this.clock}` : url);
    this.socket = socket;
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.heardAt = Date.now();
      if (event.data === HEARTBEAT_PONG) return;
      try {
        this.receive(JSON.parse(event.data) as BoardServerMessage);
      } catch (error) {
        console.error("Bad message from the board", error);
      }
    };
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.heardAt = Date.now();
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.heardAt > SILENT_MS) return socket.close(4000, "silent");
        socket.send(HEARTBEAT_PING);
      }, PING_MS);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.release();
      this.socket = null;
      if (this.stopped) return;
      // Gone for good (the office or meeting ended, or you were taken out of it).
      if (event.code === 4003 || event.code === 4004) return this.status.set("denied");
      this.retry();
    };
  }

  private retry() {
    if (this.stopped) return;
    this.status.set("offline");
    const wait = RETRY_MS[Math.min(this.attempts++, RETRY_MS.length - 1)];
    this.retryTimer = setTimeout(() => void this.open(), wait);
  }

  /** Done with a connection: whatever it hadn't confirmed goes first in line for the next one. */
  private release() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    // What arrived and wasn't taken in yet still counts: it's part of the clock this store is as of.
    this.applyIncoming();
    this.pending = [...this.inflight.flatMap((push) => push.ops), ...this.pending];
    this.inflight = [];
    this.receiving = null;
    this.live.clear();
    this.cursors.clear();
    this.people.set([]);
    this.bumpMotion();
  }

  // Receiving.

  private receive(message: BoardServerMessage) {
    switch (message.t) {
      case "hello":
        this.you = message.you;
        this.self.set(message.people.find((person) => person.id === message.you) ?? null);
        this.people.set(message.people.filter((person) => person.id !== message.you));
        this.receiving = { t: "load", full: message.full, clock: message.clock, shapes: [...message.shapes], deleted: message.deleted };
        if (message.done) this.received();
        return;
      case "shapes":
        this.receiving?.shapes.push(...message.shapes);
        if (message.done) this.received();
        return;
      case "ack":
      case "ops":
        this.incoming.push(message);
        this.scheduleApply();
        return;
      case "live": {
        const key = `${message.by}/${message.id}`;
        const now = Date.now();
        let live = this.live.get(key);
        if (live) {
          // However long it runs, it's kept to what a finished stroke could be.
          if (live.points.length < LIVE_MOST_POINTS) live.points.push(...message.points.slice(0, LIVE_MOST_POINTS - live.points.length));
        } else {
          // A few at once from one person; past that, their oldest goes.
          const theirs = [...this.live.entries()].filter(([, one]) => one.by === message.by);
          if (theirs.length >= LIVE_PER_PERSON) this.live.delete(theirs[0][0]);
          live = { by: message.by, id: message.id, color: message.color, size: message.size, marker: message.marker, pen: message.pen, points: message.points.slice(0, LIVE_MOST_POINTS), ended: null, at: now };
          this.live.set(key, live);
        }
        live.at = now;
        if (message.end) live.ended = now;
        this.bumpMotion();
        return;
      }
      case "cursor":
        if (message.x === null || message.y === null) this.cursors.delete(message.by);
        else this.cursors.set(message.by, { x: message.x, y: message.y, at: Date.now() });
        this.bumpMotion();
        return;
      case "joined":
        if (message.person.id !== this.you) this.people.set([...this.people.get().filter((one) => one.id !== message.person.id), message.person]);
        return;
      case "left":
        this.people.set(this.people.get().filter((one) => one.id !== message.id));
        this.cursors.delete(message.id);
        // What they were drawing when they went won't be finished.
        for (const [key, live] of this.live) if (live.by === message.id) this.live.delete(key);
        this.bumpMotion();
        return;
      case "error":
        if (message.code === "full") this.full.set(true);
        return;
    }
  }

  /** The board, whole or what changed, has arrived: taken in at once (it's what the screen is waiting for), then everything after it. */
  private received() {
    const load = this.receiving!;
    this.receiving = null;
    this.incoming.unshift(load);
    this.applyIncoming();
    this.heard = true;
    this.attempts = 0;
    this.status.set("open");
    this.ready.set(true);
    this.flush();
  }

  private scheduleApply() {
    if (this.applyFrame || this.applyTimer) return;
    const run = () => this.applyIncoming();
    if (typeof requestAnimationFrame !== "undefined") this.applyFrame = requestAnimationFrame(run);
    this.applyTimer = setTimeout(run, APPLY_FALLBACK_MS);
  }

  /**
   * Everything the board has said since the last frame, taken in as one
   * change: the board's copy brought up to date, and your changes it hasn't
   * confirmed laid back on top of whatever it touched.
   */
  private applyIncoming() {
    if (this.applyFrame && typeof cancelAnimationFrame !== "undefined") cancelAnimationFrame(this.applyFrame);
    if (this.applyTimer) clearTimeout(this.applyTimer);
    this.applyFrame = 0;
    this.applyTimer = null;
    if (!this.incoming.length) return;
    const batch = this.incoming;
    this.incoming = [];
    const touched = new Set<ShapeId>();
    let whole = false;
    this.store.mergeRemoteChanges(() => {
      for (const message of batch) {
        if (message.t === "load") {
          // This browser's copy, still held back: under what changed since, or gone if the board came whole.
          if (this.held) {
            if (!message.full) this.store.put(this.held);
            this.held = null;
          }
          if (message.full) {
            whole = true;
            const ids = new Set(message.shapes.map((shape) => shape.id));
            const gone = this.store.allRecords().filter((shape) => !ids.has(shape.id)).map((shape) => shape.id);
            if (gone.length) this.store.remove(gone);
          } else {
            const gone = message.deleted.filter((id) => this.store.has(id as Shape["id"]));
            if (gone.length) this.store.remove(gone as Shape["id"][]);
            message.deleted.forEach((id) => touched.add(id));
          }
          this.store.put(message.shapes.map((shape) => checkShape(shape)).filter((shape): shape is BoardShape => !!shape) as Shape[]);
          message.shapes.forEach((shape) => touched.add(shape.id));
          this.clock = message.clock;
        } else if (message.t === "ops") {
          for (const op of message.ops) {
            applyOp(this.store, op);
            touched.add(idOf(op));
          }
          this.clock = Math.max(this.clock, message.clock);
        } else {
          // Your push, kept by the board right after whatever came before it here: laid on in that order, so
          // a change of someone else's that reached the board first doesn't end up over yours on this screen.
          const push = this.inflight.find((one) => one.n === message.n);
          this.inflight = this.inflight.filter((one) => one.n !== message.n);
          for (const op of push?.ops ?? []) {
            applyOp(this.store, op);
            touched.add(idOf(op));
          }
          // What the board couldn't keep, as it really is.
          for (const op of message.fix ?? []) {
            applyOp(this.store, op);
            touched.add(idOf(op));
          }
          this.clock = Math.max(this.clock, message.clock);
        }
      }
      for (const op of [...this.inflight.flatMap((push) => push.ops), ...this.pending]) {
        if (whole || touched.has(idOf(op))) applyOp(this.store, op);
      }
    });
    // A finished stroke landing takes the place of the one being drawn.
    let gone = false;
    for (const [key, live] of this.live) {
      if (touched.has(live.id)) {
        this.live.delete(key);
        gone = true;
      }
    }
    if (gone) this.bumpMotion();
    // Room again (something taken off, here or by someone else): what you add is kept again.
    if (this.full.get() && this.store.allRecords().length < BOARD_MAX_SHAPES) this.full.set(false);
  }

  /** Lifted strokes whose shape never came, and pointers that stopped moving long ago, let go. */
  tidy(now = Date.now()) {
    let changedAny = false;
    for (const [id, cursor] of this.cursors) {
      if (now - cursor.at > CURSOR_IDLE_MS) {
        this.cursors.delete(id);
        changedAny = true;
      }
    }
    for (const [key, live] of this.live) {
      if ((live.ended && now - live.ended > LIVE_GRACE_MS) || (!live.ended && now - live.at > LIVE_IDLE_MS)) {
        this.live.delete(key);
        changedAny = true;
      }
    }
    if (changedAny) this.bumpMotion();
    else this.watch();
  }

  private bumpMotion() {
    this.motion.update((value) => value + 1);
    this.watch();
  }

  /** Someone's strokes or pointer on screen: looked at now and then, so one left behind goes even on a still board. */
  private watch() {
    if (!this.tidyTimer && (this.live.size || this.cursors.size) && !this.stopped) {
      this.tidyTimer = setTimeout(() => {
        this.tidyTimer = null;
        this.tidy();
      }, TIDY_MS);
    }
  }
}

/** A change applied to a store as the board would apply it. */
function applyOp(store: BoardStore, op: BoardOp) {
  if (op.o === "put") {
    const shape = checkShape(op.shape);
    if (shape) store.put([shape as Shape]);
  } else if (op.o === "set") {
    const existing = store.get(op.id as Shape["id"]) as Shape | undefined;
    const next = existing && applySet(existing, op.fields);
    if (next) store.put([next as Shape]);
  } else if (store.has(op.id as Shape["id"])) {
    store.remove([op.id as Shape["id"]]);
  }
}

/** A shape as the board keeps it. */
const strip = (shape: Shape): BoardShape => ({ ...shape }) as BoardShape;

/** The fields that differ between two versions of a shape, or null when none do. */
function changed(from: Shape, to: Shape): Partial<BoardShape> | null {
  const fields: Record<string, unknown> = {};
  let any = false;
  for (const key of Object.keys(to) as (keyof Shape)[]) {
    if (from[key] !== to[key]) {
      fields[key] = to[key];
      any = true;
    }
  }
  return any ? (fields as Partial<BoardShape>) : null;
}
