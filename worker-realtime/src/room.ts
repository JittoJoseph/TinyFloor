import { DurableObject } from "cloudflare:workers";
import {
  CALL_KINDS,
  VIDEO_QUALITIES,
  LAYER_RID,
  SUBSCRIBE_BATCH,
  MEDIA_KINDS,
  CloseCode,
  HEARTBEAT_PING,
  HEARTBEAT_PONG,
  PRESENCE_STATUSES,
  cleanDisplayName,
  cleanBusy,
  cleanNote,
  isCharacter,
  isFace,
  isMeetingReaction,
  MEETING_CHAT_KEPT,
  MEETING_CHAT_MAX,
  type MeetingChatMessage,
  liveBusy,
  liveNote,
  type CalendarBusy,
  type StatusNote,
  isInsideMap,
  deskSeats,
  seatTile,
  CAMPUS,
  type Floor,
  LOBBY_PIECE_MS,
  lobbyDeskOpen,
  canChange,
  carryDesk,
  deskArrival,
  deskOfKey,
  deskOfSeat,
  type PieceChange,
  MAIN_MEETING,
  MEETING_ID,
  MEETING_NAME_MAX,
  type ClientMessage,
  type MeetingErrorCode,
  type MeetingInfo,
  type MeetingMember,
  type PlayerState,
  type PresenceStatus,
  type PresentPerson,
  type RoomRole,
  type RoomTicket,
  issuedBefore,
  REVOKED_FOR_MS,
  type MediaFlags,
  type MediaKind,
  type VideoKind,
  type VideoQuality,
  type ServerMessage,
  type SfuServerMessage,
  type Whereabouts,
  TICKET_LIFETIME_MS,
  boardRoom,
  isBoardDoc,
  callBoard,
  onCallBoard,
  signTicket,
  type BoardDoc,
  type AgentResident,
  type AgentVisit,
} from "shared-protocol";

/** Where a membership taken away lately is remembered, by person (issuedBefore). */
const revokedKey = (userId: string) => `revoked:${userId}`;
import { Reporter } from "./discord";
import { readTicket, ROOM_HEADER, SPAWN_HEADER, TICKET_HEADER, WHERE_HEADER } from "./headers";
import { lobbyCopyNumber } from "./lobby";
import { Desks } from "./desks";
import { Pieces } from "./pieces";
import { MeetingClock } from "./meeting-clock";
import { qualityOf, SfuApi } from "./sfu";
import { GRANT_LIFETIME_MS, signSfu, verifySfu } from "./sfu-token";
import { dayOf, HOUR_MS, markActive, markPersonActive, Usage } from "./usage";

const DEFAULT_SPAWN = { x: 5, y: 5 };
const HEARTBEAT_TIMEOUT_MS = 90_000;
/** How often, at most, the room looks for sockets that stopped answering. */
const SWEEP_EVERY_MS = 10_000;
/**
 * Video a person may be sent at once in a meeting: a small meeting's grid of
 * the eight others (app meetingStage GRID_MOST, each its smallest layer), or
 * the spotlight's four and a screen, and one to swap in either way.
 */
const MAX_VIDEO_SUBSCRIPTIONS = 9;
const MAX_INVITES = 20;

/**
 * Actions a connection may take each second, in its first few, on top of the usual: a reconnect says again at once
 * where it was (status, note, music, calendar, its chair, its meeting), and rejoining a meeting must never be the one
 * dropped for it.
 */
const RESTORE_ACTIONS = 8;
const RESTORE_WINDOW_MS = 5_000;

/** How long a meeting someone just left stays, if they were the last, for them to come straight back to. */
const REJOIN_GRACE_MS = 15_000;

/** Per-socket limits. Kept in the attachment, so they survive hibernation. */
const LIMITS = {
  // Walking crosses about 4 tiles a second, 6 on a diagonal; this leaves headroom.
  movesPerSecond: 12,
  actionsPerSecond: 4,
  // A whole stage relaid at once: a layer note for each of the videos it shows (MAX_VIDEO_SUBSCRIPTIONS), a grant
  // and a media note, with room to spare. Letting go isn't counted.
  sfuOpsPerSecond: 16,
  // Talking starts and stops a few times a second at most; the client holds it longer.
  speakingPerSecond: 4,
  messagesPerSecond: 60,
};

interface Attachment {
  room: string;
  userId: string;
  name: string;
  character: string;
  /** Their photo or colour, off the floor (shared-protocol profile.ts). */
  face?: string;
  guest: boolean;
  /** An AI agent (shared-protocol agent.ts): on the floor like anyone, but never counted as a person here. */
  agent?: string;
  role: RoomRole;
  x: number;
  y: number;
  status: PresenceStatus;
  /** Their status note, as the API keeps it; the room only passes it on. */
  note?: StatusNote | null;
  /** Playing music in TinyFloor, for the mark on their name tag. */
  listening?: boolean;
  /** In a meeting by their calendar, as their page says; the room only passes it on. */
  calendar?: CalendarBusy | null;
  seat: number | null;
  meeting: string | null;
  /** When this person joined their meeting, for usage totals and the meeting's clock. */
  meetingSince: number | null;
  speaking: boolean;
  /** When they last started or stopped talking in this meeting: the stages are about to show them big. */
  spokeAt?: number;
  /** Quiet since, their camera still sends the layers kept for a speaker: worked out again then (syncLayers). */
  trimAt?: number;
  /** Since when they've been in a call on the floor, and seeing video in it, as they report (docs/costs.md). */
  callSince?: number | null;
  videoSince?: number | null;
  /** Their time up to here is in the usage totals already (countHour); what's left to count starts here. */
  countedAt?: number;
  /**
   * What they publish, on their own SFU session (their client makes its own
   * SFU requests: sfu-route.ts), as their client told the room (`tracks`).
   * `layers`: the camera layers they were last told someone watches (syncLayers).
   */
  media: { sid: string; kinds: MediaKind[]; layers?: string } | null;
  /**
   * The video they receive, as their client reports it, on that receiving
   * session: reserved when granted (mid "" until reported), for the cap and
   * the camera layers. Voices aren't kept: never capped, and cheap.
   */
  pulls?: { sid: string; subs: RoutePull[] } | null;
  flags: MediaFlags | null;
  joinedAt: number;
  lastSeenAt: number;
  /** Set when this socket was closed on purpose, so its close event doesn't announce a departure. */
  leaving: boolean;
  second: number;
  moves: number;
  actions: number;
  sfuOps: number;
  speakingOps?: number;
  messages: number;
}

/** Where what's still to count of someone's time since `since` starts. */
const uncounted = (me: Attachment, since: number) => Math.max(since, me.countedAt ?? 0);

/**
 * One workspace room, or one copy of the public lobby.
 *
 * Built for hibernation: everything needed after waking up lives in the
 * WebSocket attachments or the room's SQLite, and the few timers (closing what
 * someone who left still receives) last seconds: a room with one running is
 * awake and paid for, so what takes longer waits for the room's alarm. The
 * heartbeat is answered by the runtime without waking the room.
 */
export class Room extends DurableObject<Env> {
  /**
   * Attachments as they are right now. Reading one back from the socket costs a
   * deserialize, and a broadcast reads every socket's, so they are kept here
   * and only written back when something worth surviving hibernation changes.
   */
  private readonly attachments = new WeakMap<WebSocket, Attachment>();
  /** When the room last looked for sockets that went quiet, in memory only. */
  private sweptAt = 0;
  /** Started, or woken: just restarted, the room keeps its meetings for everyone to come back to (WAKE_GRACE_MS). */
  private readonly wokeAt = Date.now();
  /** Receiving sessions of people who left, closed once the grace is over (revokeLater). */
  private readonly revoking = new Map<string, { timer: ReturnType<typeof setTimeout>; paused: boolean }>();
  /** Those closed, by when: a client coming back to one is told to make a new one. */
  private readonly revoked = new Map<string, number>();
  private readonly reporter: Reporter;
  private readonly sfuApi: SfuApi;
  private usage!: Usage;
  private desks!: Desks;
  private pieces!: Pieces;
  /** Meeting hours, made once the room knows whether it is an office or a lobby copy. */
  private clockCache: MeetingClock | null = null;
  /** Whether chat has heard about the main meeting since this room woke (tellChatAboutMain). */
  private mainTold = false;
  /** The office's own floor, once an admin has published a layout (layout.ts); Campus until then. */
  private ownFloor: { version: number; floor: Floor } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    this.reporter = new Reporter(env.DISCORD_WEBHOOK_URL);
    this.sfuApi = new SfuApi(env.REALTIME_APP_ID, env.REALTIME_APP_SECRET);
    this.createTables();
  }

  private createTables(): void {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS room_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    // Meetings someone started. The main meeting has no row: it is always there.
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, name TEXT, by_name TEXT, created_at INTEGER NOT NULL)",
    );
    // The boards ever opened here (a ticket asked for), and who is at each now (as the board's own object says).
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS boards (doc TEXT PRIMARY KEY, people TEXT NOT NULL DEFAULT '[]')");
    // What was said in each meeting while it lasts (MeetingChatMessage): let go once it's over (clearMeetingChat).
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS meeting_chat (id TEXT PRIMARY KEY, meeting TEXT NOT NULL, sender TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    this.ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS meeting_chat_by_meeting ON meeting_chat (meeting, at)");
    // The office's agents (agent.ts AgentResident): at their desks for good, with nobody's tab holding them there.
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    // Entries that aren't something said (the board opened): their kind. Added later, so to tables made before.
    try {
      this.ctx.storage.sql.exec("ALTER TABLE meeting_chat ADD COLUMN kind TEXT");
    } catch {
    }
    // A meeting nobody has been in for a day said all it will.
    this.ctx.storage.sql.exec("DELETE FROM meeting_chat WHERE at < ?", Date.now() - 24 * 60 * 60 * 1000);
    // The old whiteboard kept its strokes here; boards have their own objects now (board.ts) and what was drawn before is let go.
    this.ctx.storage.sql.exec("DROP TABLE IF EXISTS board_strokes");
    this.usage = new Usage(this.ctx.storage.sql, this.env.DB);
    const state = (key: string) => this.readState(key);
    // An office from before Campus (the floor it was on unsaid, or another): its desk claims settle onto Campus's desks, once.
    const fromOldFloor = state("floor") !== CAMPUS.id;
    // The office's own floor, kept with the layout it was made from (publishLayout).
    const version = Number(state("layout_version") ?? 0);
    const own = version ? state("layout_floor") : undefined;
    if (own) this.ownFloor = { version, floor: JSON.parse(own) as Floor };
    this.desks = new Desks(this.ctx.storage.sql, () => this.floor, fromOldFloor);
    this.pieces = new Pieces(this.ctx.storage.sql);
    if (fromOldFloor) {
      // What was made of the old floor's desks has no desk on Campus to stand on.
      this.ctx.storage.sql.exec("DELETE FROM pieces");
      this.writeState("floor", CAMPUS.id);
    }
  }

  private readState(key: string): string | undefined {
    return this.ctx.storage.sql.exec<{ value: string }>("SELECT value FROM room_state WHERE key = ?", key).toArray()[0]?.value;
  }

  private writeState(key: string, value: string): void {
    this.ctx.storage.sql.exec("INSERT INTO room_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value);
  }

  /**
   * When a meeting was last left: kept, not held in memory, so a meeting its
   * last person is coming straight back to (REJOIN_GRACE_MS) outlives the room
   * going to sleep meanwhile.
   */
  private emptiedAt(meeting: string): number {
    return Number(this.readState(`emptied:${meeting}`) ?? 0);
  }

  private get floor(): Floor {
    return this.ownFloor?.floor ?? CAMPUS;
  }

  /** The office's layout as kept here (null: it's on Campus), its version, and whose desk is whose by the desk's key. */
  officeLayout(): { layout: unknown | null; version: number; desks: Array<{ desk: string; userId: string; name: string }> } {
    const kept = this.readState("layout");
    const desks = this.desks.list().flatMap((one) => {
      const desk = deskOfSeat(one.seat, this.floor);
      return desk ? [{ desk, userId: one.userId, name: one.name }] : [];
    });
    return { layout: kept ? (JSON.parse(kept) as unknown) : null, version: this.ownFloor?.version ?? 0, desks };
  }

  /** The office's own floor, as JSON: null while it's on Campus. */
  officeFloor(): { version: number; floor: string } | null {
    const floor = this.ownFloor && this.readState("layout_floor");
    return this.ownFloor && floor ? { version: this.ownFloor.version, floor } : null;
  }

  /**
   * An admin published a layout (the API checked it and worked out its
   * floor, layout.ts). Only onto the version they started from: someone
   * else's published since isn't overwritten unseen. The office moves onto
   * it: each desk's owner keeps it, and what they made of it, wherever it
   * stands now (a desk that's gone: the free one nearest, made afresh);
   * everyone sitting stands, and everyone here is told.
   */
  publishLayout(layout: unknown, floorJson: string, base: number): { ok: true; version: number } | { ok: false; version: number } {
    const version = this.ownFloor?.version ?? 0;
    const next = JSON.parse(floorJson) as Floor;
    if (base !== version || next.version !== base + 1) return { ok: false, version };
    const from = this.floor;
    this.writeState("layout", JSON.stringify(layout));
    this.writeState("layout_floor", floorJson);
    this.writeState("layout_version", String(next.version));
    this.ownFloor = { version: next.version, floor: next };
    const kept = this.desks.moveFloor(from);
    // What people made of their desks stays on them, where the desk is the same one and the change still fits it.
    for (const row of this.pieces.rows()) {
      const desk = kept.get(row.userId);
      if (!desk || desk.from !== desk.to || row.desk !== desk.from || !canChange(row.key, row.change, desk.to, {}, next)) this.pieces.remove(row.key);
    }
    // Everyone sitting gets up: their chair may be somewhere else now, or gone. Each is told by the floor message itself.
    for (const socket of this.present()) {
      const me = this.attachmentOf(socket);
      if (me.seat === null) continue;
      me.seat = null;
      this.remember(socket, me);
      this.broadcast({ t: "stood", id: me.userId }, undefined, me.userId);
    }
    this.broadcast({ t: "floor", version: next.version, desks: this.desks.list(), pieces: this.pieces.all() });
    return { ok: true, version: next.version };
  }

  presenceCount(): number {
    return this.people().length;
  }

  /** Who is here, once each, for a door or a dashboard that shows them before you walk in. */
  presentPeople(limit = 8): PresentPerson[] {
    const seen = new Map<string, PresentPerson>();
    for (const socket of this.present()) {
      const { userId, name, character, face, status } = this.attachmentOf(socket);
      if (!seen.has(userId)) seen.set(userId, { id: userId, name, character, face: face ?? "", status });
      if (seen.size >= limit) break;
    }
    return [...seen.values()];
  }

  private attachmentOf(socket: WebSocket): Attachment {
    let attachment = this.attachments.get(socket);
    if (!attachment) {
      attachment = socket.deserializeAttachment() as Attachment;
      this.attachments.set(socket, attachment);
    }
    return attachment;
  }

  /** Keeps an attachment through hibernation. Only state that must outlive it needs this. */
  private remember(socket: WebSocket, attachment: Attachment): void {
    this.attachments.set(socket, attachment);
    socket.serializeAttachment(attachment);
  }

  /** The office closed: everyone leaves, for good. */
  async disconnectAll(): Promise<void> {
    const sockets = this.present();
    for (const socket of sockets) {
      const attachment = this.attachmentOf(socket);
      this.letGo(attachment);
      this.closeQuietly(socket, CloseCode.RoomClosed, "room_closed", attachment);
    }
    if (sockets.length) await this.headcountChanged(this.attachmentOf(sockets[0]).room);
  }

  /** The room was deleted for good: everyone leaves and its storage goes. */
  async forget(): Promise<void> {
    const room = this.roomName();
    if (room) await Promise.all(this.boardObjects(room).map((board) => board.forget().catch(() => {})));
    await this.disconnectAll();
    // Pending usage was handed to D1 as everyone left, so nothing is lost here.
    await this.ctx.storage.deleteAll();
    this.clockCache = null;
    this.createTables();
  }

  /** A membership ended: that person leaves the floor, and their desk is free again. */
  async disconnectMember(userId: string): Promise<void> {
    // A ticket they got just before still has up to a minute to run: it mustn't let them back in (fetch).
    await this.ctx.storage.put(revokedKey(userId), Date.now());
    const desk = this.desks.of(userId);
    if (this.desks.release(userId)) this.broadcastDesks();
    if (desk !== null) this.resetDesk(desk);
    let room: string | null = null;
    for (const socket of this.present()) {
      const attachment = this.attachmentOf(socket);
      if (attachment.userId !== userId) continue;
      this.depart(attachment);
      this.closeQuietly(socket, CloseCode.AccessRevoked, "access_revoked", attachment);
      room = attachment.room;
    }
    if (room) await this.headcountChanged(room);
    const name = this.roomName();
    if (name) await Promise.all(this.boardObjects(name).map((board) => board.disconnect(userId).catch(() => {})));
  }

  /**
   * An agent at its desk (realtime agent.ts), for good: the first time, a
   * free desk nobody is sitting at is claimed for it, and it's on everyone's
   * floor from then on, whatever it's up to (AgentResident). False when every
   * desk is someone's: it isn't on the floor until one frees up.
   */
  agentHere(update: AgentResident): boolean {
    const before = this.resident(update.id);
    const seat = this.residentDesk(update.id, update.name);
    if (seat === null) return false;
    // Over with someone only while it waits on them: at work again, or done, it goes back to its desk.
    const away = before?.visit && update.state === "waiting" ? before.visit : null;
    const resident: AgentResident = { ...update, visit: away };
    this.saveResident(resident);
    if (before?.visit && !away) this.backToDesk(resident, seat);
    if (!before) {
      this.broadcast({ t: "player_joined", player: this.residentState(resident, seat) });
      return true;
    }
    if (before.name !== resident.name) {
      this.desks.rename(resident.id, resident.name);
      this.broadcast({ t: "renamed", id: resident.id, name: resident.name });
    }
    if (before.character !== resident.character || before.face !== resident.face) {
      this.broadcast({ t: "look", id: resident.id, character: resident.character, face: resident.face });
    }
    if (JSON.stringify(before.note) !== JSON.stringify(resident.note)) this.broadcast({ t: "note", id: resident.id, note: resident.note });
    if (
      before.state !== resident.state ||
      !!before.listening !== !!resident.listening ||
      !!before.ready !== !!resident.ready ||
      JSON.stringify(before.last ?? null) !== JSON.stringify(resident.last ?? null)
    ) {
      this.broadcast({ t: "agent_state", id: resident.id, state: resident.state, last: resident.last ?? null, listening: !!resident.listening, ready: !!resident.ready });
    }
    return true;
  }

  /**
   * An agent that asked someone something goes over to them while it waits:
   * beside them on the floor, or at their desk while they're in a meeting or
   * on a call. It stays at its own desk when they're focusing (busy) or not in
   * the office. False when it stays.
   */
  agentVisit(id: string, to: string, ask?: AgentVisit["ask"]): boolean {
    const resident = this.resident(id);
    const seat = this.desks.of(id);
    if (!resident || seat === null || to === id) return false;
    const socket = this.present().find((one) => this.attachmentOf(one).userId === to);
    const them = socket ? this.attachmentOf(socket) : null;
    if (them?.status === "busy") return false;
    let visit: AgentVisit | null = null;
    if (them && !them.meeting && !them.callSince && them.status !== "in_call") {
      visit = { to, x: them.x, y: them.y, seat: them.seat, ...(ask ? { ask } : {}) };
    } else if (them) {
      // In a meeting or on a call: it waits at their desk, for when they're back. Not in the office: it stays at its own.
      const desk = this.desks.of(to);
      if (desk !== null && desk !== them?.seat) {
        const at = seatTile(desk, this.floor);
        visit = { to, x: at.x, y: at.y, seat: desk, ...(ask ? { ask } : {}) };
      }
    }
    if (!visit) return false;
    this.saveResident({ ...resident, visit });
    this.broadcast({ t: "agent_visit", id, visit });
    return true;
  }

  /** An agent back from someone it went over to, to its desk (no change when it's there already). */
  agentBack(id: string): void {
    const resident = this.resident(id);
    const seat = this.desks.of(id);
    if (!resident?.visit || seat === null) return;
    const back = { ...resident, visit: null };
    this.saveResident(back);
    this.backToDesk(back, seat);
  }

  private backToDesk(resident: AgentResident, seat: number): void {
    const at = seatTile(seat, this.floor);
    this.broadcast({ t: "sat", id: resident.id, seat, x: at.x, y: at.y });
  }

  private saveResident(resident: AgentResident): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO agents (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data",
      resident.id,
      JSON.stringify(resident),
    );
  }

  /** An agent taken out of the office: off the floor, its desk let go. */
  agentGone(id: string): void {
    if (!this.resident(id)) return;
    this.ctx.storage.sql.exec("DELETE FROM agents WHERE id = ?", id);
    const desk = this.desks.of(id);
    if (this.desks.release(id)) this.broadcastDesks();
    if (desk !== null) this.resetDesk(desk);
    this.broadcast({ t: "player_left", id });
  }

  private resident(id: string): AgentResident | null {
    const row = this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM agents WHERE id = ?", id).toArray()[0];
    return row ? (JSON.parse(row.data) as AgentResident) : null;
  }

  /** Every agent at its desk, as players on the floor; `except` is whoever's asking. */
  private residentStates(except?: string): PlayerState[] {
    const out: PlayerState[] = [];
    for (const row of this.ctx.storage.sql.exec<{ data: string }>("SELECT data FROM agents").toArray()) {
      const resident = JSON.parse(row.data) as AgentResident;
      if (resident.id === except) continue;
      const seat = this.desks.of(resident.id);
      if (seat !== null) out.push(this.residentState(resident, seat));
    }
    return out;
  }

  private residentState(resident: AgentResident, seat: number): PlayerState {
    const visit = resident.visit ?? null;
    const at = visit ?? seatTile(seat, this.floor);
    return {
      id: resident.id,
      name: resident.name,
      character: resident.character,
      face: resident.face,
      x: at.x,
      y: at.y,
      status: "available",
      guest: false,
      agent: resident.client || "mcp",
      agentState: resident.state,
      agentLast: resident.last ?? null,
      agentListening: !!resident.listening,
      agentReady: !!resident.ready,
      agentVisit: visit,
      seat: visit ? null : seat,
      note: liveNote(resident.note),
    };
  }

  /** An agent's own desk, claimed the first time from the free ones nobody is sitting at. */
  private residentDesk(userId: string, name: string): number | null {
    let seat = this.desks.of(userId);
    if (seat !== null) return seat;
    const claimed = new Set(this.desks.list().map((one) => one.seat));
    const taken = new Set(this.present().map((socket) => this.attachmentOf(socket).seat));
    const free = deskSeats(this.floor).filter((one) => !claimed.has(one) && !taken.has(one));
    if (!free.length) return null;
    seat = free[Math.floor(Math.random() * free.length)];
    if (!this.desks.claim(seat, userId, name, Date.now())) return null;
    this.broadcastDesks();
    return seat;
  }

  /** When someone's membership here was taken away, if lately (within REVOKED_FOR_MS); older records are let go. */
  private async revokedAt(userId: string): Promise<number | undefined> {
    const at = await this.ctx.storage.get<number>(revokedKey(userId));
    if (at === undefined) return undefined;
    if (Date.now() - at > REVOKED_FOR_MS) {
      await this.ctx.storage.delete(revokedKey(userId));
      return undefined;
    }
    return at;
  }

  async fetch(request: Request): Promise<Response> {
    const ticket = readTicket(request.headers.get(TICKET_HEADER));
    const room = request.headers.get(ROOM_HEADER);
    if (!ticket || !room) return new Response("Unauthorized", { status: 401 });
    // Taken out of the office after this ticket was issued: it doesn't let them back in.
    if (issuedBefore(ticket, await this.revokedAt(ticket.sub))) return new Response("Forbidden", { status: 403 });

    const now = Date.now();
    this.dropStaleSockets(now);

    const { 0: client, 1: server } = new WebSocketPair();

    // One connection per person: the older one goes, without a player_left,
    // because the new one arrives as player_joined for the same id.
    for (const previous of this.ctx.getWebSockets(userTag(ticket.sub))) {
      const old = this.attachmentOf(previous);
      if (!old.leaving) this.letGo(old);
      this.closeQuietly(previous, CloseCode.Replaced, "replaced");
    }

    if (!ticket.agent && this.people().length >= ticket.cap) {
      server.accept();
      server.close(CloseCode.RoomFull, "room_full");
      await this.headcountChanged(room);
      return new Response(null, { status: 101, webSocket: client });
    }

    const { arrive, ...spawn } = spawnFrom(request.headers.get(SPAWN_HEADER), this.floor);
    const attachment: Attachment = {
      room,
      userId: ticket.sub,
      name: ticket.name,
      character: ticket.character,
      face: isFace(ticket.face) ? ticket.face : "",
      guest: ticket.role === "guest",
      ...(ticket.agent ? { agent: ticket.agent } : {}),
      role: ticket.role,
      ...spawn,
      status: "available",
      note: liveNote(ticket.note),
      seat: null,
      meeting: null,
      meetingSince: null,
      speaking: false,
      media: null,
      flags: null,
      joinedAt: now,
      lastSeenAt: now,
      leaving: false,
      second: Math.floor(now / 1000),
      moves: 0,
      actions: -RESTORE_ACTIONS,
      sfuOps: 0,
      messages: 0,
    };

    // Arriving in an office (not coming back after a dropped connection), a
    // member appears a few steps from their desk and walks in to sit down, so
    // the team sees them arrive; without a desk yet, beside a free one (docs/product.md).
    const office = lobbyCopyNumber(room) === null;
    const desk = office && !attachment.guest ? this.desks.of(ticket.sub) : null;
    const arriving = arrive && office && !attachment.guest;
    // Walking into the demo office is told too, so the people there can wave, as in an office.
    const announced = arriving || (arrive && !office);
    const near = arriving ? this.arrivalNear(desk) : null;
    if (near) Object.assign(attachment, near);
    const renamed = desk !== null && this.desks.rename(ticket.sub, ticket.name);

    const others = [...this.present().map((socket) => playerState(this.attachmentOf(socket))), ...this.residentStates(ticket.sub)];
    this.nameRoom(room);
    // The plan's hours as the ticket had them, unless the API has said since (a plan changed after it was issued).
    if (typeof ticket.hours === "number" && this.ticketNewerThanAllowance(ticket) && this.clock()?.setAllowance(ticket.hours)) this.clockChanged(room, now);

    this.ctx.acceptWebSocket(server, [userTag(ticket.sub)]);
    this.remember(server, attachment);
    if (!this.mainTold) {
      this.mainTold = true;
      this.tellChatAboutMain(room);
    }

    send(server, {
      t: "welcome",
      self: playerState(attachment),
      players: others,
      music: { track: 0, playing: false, startedAt: 0, offset: 0 },
      meetings: this.meetingsOf(room),
      usage: this.clock()!.usage(now),
      desks: this.desks.list(!office),
      pieces: this.pieces.all(),
      boards: this.boardsPeople(),
      ...(office ? { floor: this.ownFloor?.version ?? 0 } : {}),
    });
    this.broadcast({ t: "player_joined", player: playerState(attachment), ...(announced ? { arrived: true } : {}) }, server);
    if (renamed) this.broadcastDesks(server);
    this.reportToDiscord(room, attachment.name, attachment.character, request.headers.get(WHERE_HEADER));
    // An office is in use when its people are: an agent working alone doesn't count.
    if (!ticket.agent) {
      this.ctx.waitUntil(this.noteActive(room, ticket.sub, now));
      this.rearm(now);
    }
    await this.headcountChanged(room);

    return new Response(null, { status: 101, webSocket: client });
  }

  /** Where someone arriving appears: by their desk, or by a free one, chosen at random. */
  private arrivalNear(desk: number | null): { x: number; y: number } | null {
    if (desk !== null) return deskArrival(desk, this.floor);
    const claimed = new Set(this.desks.list().map((one) => one.seat));
    const taken = new Set(this.present().map((socket) => this.attachmentOf(socket).seat));
    const free = deskSeats(this.floor).filter((seat) => !claimed.has(seat) && !taken.has(seat));
    return free.length ? deskArrival(free[Math.floor(Math.random() * free.length)], this.floor) : null;
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    const me = this.attachmentOf(socket);
    if (me.leaving) return;

    me.lastSeenAt = now;
    if (!this.withinLimits(socket, me, now)) {
      await this.headcountChanged(me.room);
      return;
    }

    const message = parse(raw);
    if (!message) {
      this.remember(socket, me);
      send(socket, { t: "error", code: "bad_message" });
      return;
    }

    switch (message.t) {
      case "move":
        this.move(socket, me, message.x, message.y, message.d, message.r);
        break;
      case "walk_to":
        this.walkTo(socket, me, message.x, message.y, message.r, message.to);
        break;
      case "sit":
        this.sit(socket, me, message);
        break;
      case "stand":
        this.stand(me, message.x, message.y);
        break;
      case "status":
        this.setStatus(me, message.status);
        break;
      case "note":
        this.setNote(me, message.note);
        break;
      case "listening":
        this.setListening(me, message.on);
        break;
      case "calendar":
        this.setCalendar(me, message.busy);
        break;
      case "rename":
        this.rename(socket, me, message.name);
        break;
      case "look":
        this.changeLook(socket, me, message.character, message.face);
        break;
      case "board_ticket":
        if (this.takeAction(me)) await this.boardTicket(socket, me, message.doc);
        break;
      case "call":
        this.relayCall(socket, me, message);
        break;
      case "meeting_join":
        this.joinMeeting(socket, me, message.meeting);
        break;
      case "meeting_start":
        this.startMeeting(socket, me, message);
        break;
      case "meeting_leave":
        // Never refused: the app has already let the meeting go, and a refused leave kept them in it, counted.
        this.leaveMeeting(me);
        break;
      case "meeting_say":
        this.sayInMeeting(me, message.text);
        break;
      case "meeting_react":
        this.reactInMeeting(me, message.emoji);
        break;
      case "meeting_invite":
        this.invite(me, message.to);
        break;
      case "speaking":
        this.setSpeaking(me, message.on);
        break;
      case "call_usage":
        this.callUsage(me, !!message.call, !!message.video, now);
        break;
      case "wave":
        this.wave(me, message.to);
        break;
      case "poke":
        this.poke(me, message.to);
        break;
      case "desk_claim":
        this.claimDesk(me, message.seat, now);
        break;
      case "piece":
        this.changePiece(socket, me, message.key, message.change, now);
        break;
      case "desk_reset": {
        const mine = this.desks.of(me.userId);
        if (this.takeAction(me) && (!me.guest || lobbyCopyNumber(me.room) !== null) && mine !== null) this.resetDesk(mine);
        break;
      }
      case "sfu": {
        const request = message as unknown as Record<string, unknown>;
        // Letting go is never refused: media let go of would keep coming. The rest is refused out loud, so what waits
        // on it moves on.
        if (request.op !== "unpull" && ++me.sfuOps > LIMITS.sfuOpsPerSecond) {
          return sendSfu(socket, { op: "error", code: "too_many", ...refOf(request) });
        }
        // A grant is signed meanwhile, and other messages from this person may be handled: saved first, re-read after.
        this.remember(socket, me);
        return this.sfu(socket, request);
      }
      default:
        send(socket, { t: "error", code: "bad_message" });
    }
    this.remember(socket, me);

    if (this.dropStaleSockets(now)) await this.headcountChanged(me.room);
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    if (this.farewell(socket, code)) await this.headcountChanged(this.attachmentOf(socket).room);
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    if (this.farewell(socket, 1011)) await this.headcountChanged(this.attachmentOf(socket).room);
  }

  // Handlers below change `me`; webSocketMessage saves it once they return.

  /**
   * Where someone's feet are, tile by tile. There is no distance check: a click
   * to walk records the destination straight away, so steering off halfway
   * legitimately "jumps" back from it. Over the rate limit, moves are dropped
   * quietly; the client sends its final tile when it stops, which catches up.
   */
  private move(socket: WebSocket, me: Attachment, x: number, y: number, d: unknown, r: unknown): void {
    if (!isInsideMap(x, y, this.floor)) {
      send(socket, { t: "move_rejected", x: me.x, y: me.y });
      return;
    }
    const heading = Number.isInteger(d) && (d as number) >= 0 && (d as number) < 8 ? { d: d as number } : {};
    me.moves++;
    // Over the limit a turn is dropped, but never a stop: it's the one that says where they ended up, and the client
    // doesn't send it again (others would walk them on, off into a wall). Stops are still within the messages limit.
    if (me.moves > LIMITS.movesPerSecond && "d" in heading) return;
    this.leaveSeat(me);
    me.x = x;
    me.y = y;
    const running = "d" in heading && r === 1 ? { r: 1 as const } : {};
    this.broadcast({ t: "moved", id: me.userId, x, y, ...heading, ...running }, socket);
  }

  private walkTo(socket: WebSocket, me: Attachment, x: number, y: number, r: unknown, to: unknown): void {
    if (!this.takeAction(me) || !isInsideMap(x, y, this.floor)) return;
    this.leaveSeat(me);
    me.x = x;
    me.y = y;
    const over = typeof to === "string" && to.length <= 64 && to !== me.userId ? { to } : {};
    this.broadcast({ t: "walking", id: me.userId, x, y, ...(r === 1 ? { r: 1 as const } : {}), ...over }, socket);
  }

  private sit(socket: WebSocket, me: Attachment, message: Extract<ClientMessage, { t: "sit" }>): void {
    const { seat, x, y } = message;
    // Over the limit, said no to like a taken chair: the client has sat down already, and gets up again.
    if (!this.takeAction(me)) {
      if (Number.isInteger(seat)) send(socket, { t: "sit_rejected", seat });
      return;
    }
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.floor.shell.size[0] * this.floor.shell.size[1] || !isInsideMap(x, y, this.floor)) return;

    const owner = this.desks.ownerOf(seat);
    // An agent's chair: it sits there for good.
    const taken =
      (owner !== null && owner !== me.userId && !!this.resident(owner)) ||
      this.present().some((other) => {
        const them = this.attachmentOf(other);
        return them.userId !== me.userId && them.seat === seat;
      });
    if (taken || (owner !== null && owner !== me.userId && !this.openToClaim(seat, me, Date.now()))) {
      send(socket, { t: "sit_rejected", seat });
      return;
    }

    this.leaveSeat(me);
    me.seat = seat;
    me.x = x;
    me.y = y;
    this.broadcast({ t: "sat", id: me.userId, seat, x, y }, socket);
  }

  private stand(me: Attachment, x: number, y: number): void {
    // Never dropped for the action limit: a chair kept for someone already up and walking about is a chair nobody can
    // have. Counted all the same, and still within the messages limit.
    this.takeAction(me);
    if (isInsideMap(x, y, this.floor)) {
      me.x = x;
      me.y = y;
    }
    this.leaveSeat(me);
  }

  /**
   * Claiming a desk: a member's, in an office; anyone's in the demo office,
   * where someone else's can be claimed from its chair once it's open to it
   * (lobby.ts: every desk taken, and this one held long enough).
   */
  private claimDesk(me: Attachment, seat: unknown, now: number): void {
    if (!this.takeAction(me) || !Number.isInteger(seat)) return;
    const lobby = lobbyCopyNumber(me.room) !== null;
    if (me.guest && !lobby) return;
    const owner = this.desks.ownerOf(seat as number);
    const takeOver = owner !== null && owner !== me.userId;
    if (takeOver && (me.seat !== seat || !this.openToClaim(seat as number, me, now))) return;
    const before = this.desks.of(me.userId);
    if (!this.desks.claim(seat as number, me.userId, me.name, now, takeOver) || before === seat) return;
    this.broadcastDesks();
    // In an office what you made of your desk comes with you, and the one given up goes back to the floor's own:
    // the next person gets a clean one. The demo office's changes go back one at a time instead, each in its own time.
    if (before !== null && !lobby) this.moveDesk(before, seat as number, me.userId, now);
  }

  /** Someone moved desks: their changes to the old one go onto the new one where they fit, and everyone sees it. */
  private moveDesk(from: number, to: number, userId: string, now: number): void {
    const old = deskOfSeat(from, this.floor);
    const desk = deskOfSeat(to, this.floor);
    if (!old) return;
    const carried = desk ? carryDesk(old, desk, this.pieces.all(), this.floor) : {};
    // Only theirs on the new one: anything left on it from before goes, as it would have when it was let go.
    const leftover = !!desk && this.pieces.clearDesk(desk);
    let changed = this.pieces.clearDesk(old) || leftover;
    for (const [key, change] of Object.entries(carried)) {
      this.pieces.set(key, desk!, change, userId, now);
      changed = true;
    }
    if (changed) this.broadcast({ t: "pieces", pieces: this.pieces.all() });
  }

  /** Someone else's desk in the demo office that this person may sit at and claim (lobby.ts); never in an office. */
  private openToClaim(seat: number, me: Attachment, now: number): boolean {
    if (lobbyCopyNumber(me.room) === null) return false;
    const desks = this.desks.list(true);
    const desk = desks.find((one) => one.seat === seat);
    return !!desk && desk.userId !== me.userId && lobbyDeskOpen(desk, desks, now);
  }

  /**
   * Someone changes a piece of their own desk (shared-protocol office.ts says
   * what may change): everyone sees it. A change that isn't theirs to make, or
   * doesn't fit, gets the office's pieces back, so their floor shows what's so.
   */
  private changePiece(socket: WebSocket, me: Attachment, key: unknown, change: unknown, now: number): void {
    if (!this.takeAction(me) || typeof key !== "string" || key.length > 80) return;
    const lobby = lobbyCopyNumber(me.room) !== null;
    if (me.guest && !lobby) return;
    const mine = this.desks.of(me.userId);
    const desk = mine === null ? null : deskOfSeat(mine, this.floor);
    const next = (change ?? null) as PieceChange | null;
    const changes = this.pieces.all();
    if (!isPieceChange(next) || !canChange(key, next, desk, changes, this.floor)) {
      send(socket, { t: "pieces", pieces: changes });
      return;
    }
    this.pieces.set(key, deskOfKey(key, this.floor)!, next, me.userId, now);
    this.broadcast({ t: "piece", key, change: next, by: me.userId });
    // In the demo office it goes back by itself (lobby.ts): the room wakes for it.
    if (lobby) this.rearm(now);
  }

  /** A desk's pieces back to the floor's own, and everyone told. */
  private resetDesk(seat: number): void {
    const desk = deskOfSeat(seat, this.floor);
    if (desk && this.pieces.clearDesk(desk)) this.broadcast({ t: "pieces", pieces: this.pieces.all() });
  }

  /** A wave to someone who is here: the whole floor sees it, a hello in passing (docs/product.md). */
  private wave(me: Attachment, to: unknown): void {
    if (!this.takeAction(me) || typeof to !== "string" || to === me.userId) return;
    if (!this.present().some((socket) => this.attachmentOf(socket).userId === to)) return;
    this.broadcast({ t: "waved", from: me.userId, to });
  }

  /** A poke at someone who is here: like a wave, the whole floor sees it and they're told. */
  private poke(me: Attachment, to: unknown): void {
    if (!this.takeAction(me) || typeof to !== "string" || to === me.userId) return;
    if (!this.present().some((socket) => this.attachmentOf(socket).userId === to)) return;
    this.broadcast({ t: "poked", from: me.userId, to });
  }

  /** Everyone hears the desks again; a newcomer already had them in its welcome. */
  private broadcastDesks(except?: WebSocket): void {
    const room = this.roomName();
    const desks = this.desks.list(!!room && lobbyCopyNumber(room) !== null);
    this.broadcast({ t: "desks", desks }, except);
  }

  private setStatus(me: Attachment, status: PresenceStatus): void {
    if (!this.takeAction(me) || !PRESENCE_STATUSES.includes(status)) return;
    me.status = status;
    this.broadcast({ t: "status", id: me.userId, status });
  }

  /** A status note changed: the API has kept it, and everyone here sees it now. */
  private setListening(me: Attachment, on: unknown): void {
    if (!this.takeAction(me)) return;
    const listening = on === true;
    if (listening === !!me.listening) return;
    me.listening = listening;
    this.broadcast({ t: "listening", id: me.userId, on: listening });
  }

  private setCalendar(me: Attachment, busy: unknown): void {
    if (!this.takeAction(me) || me.guest) return;
    me.calendar = cleanBusy(busy);
    this.broadcast({ t: "calendar", id: me.userId, busy: me.calendar });
  }

  private setNote(me: Attachment, note: unknown): void {
    if (!this.takeAction(me) || me.guest) return;
    me.note = cleanNote(note);
    this.broadcast({ t: "note", id: me.userId, note: me.note });
  }

  /**
   * A new name, saved to the account a moment ago (or, on the demo office's
   * floor, the Google name of someone who signed up from it): kept through
   * hibernation and shown to everyone here, without walking out and back in.
   * A guest in an office has no account to rename; the next ticket carries the
   * account's name either way.
   */
  private rename(socket: WebSocket, me: Attachment, name: unknown): void {
    if (!this.takeAction(me) || (me.guest && lobbyCopyNumber(me.room) === null)) return;
    const clean = cleanDisplayName(name);
    if (!clean || clean === me.name) return;
    me.name = clean;
    this.remember(socket, me);
    this.broadcast({ t: "renamed", id: me.userId, name: clean });
  }

  /** How you look changed: kept through hibernation, for whoever arrives next, and shown to everyone here. */
  private changeLook(socket: WebSocket, me: Attachment, character: unknown, face: unknown): void {
    const nextFace = face === undefined ? (me.face ?? "") : face;
    if (!this.takeAction(me) || !isCharacter(character) || !isFace(nextFace)) return;
    if (character === me.character && nextFace === (me.face ?? "")) return;
    me.character = character;
    me.face = nextFace;
    this.remember(socket, me);
    this.broadcast({ t: "look", id: me.userId, character, face: nextFace });
  }

  /**
   * A ticket to one of this room's boards (board.ts), for a minute, like the
   * room's own. The office board is everyone's here; a meeting's is for the
   * people in that meeting; a call's for the two it's named for.
   */
  private async boardTicket(socket: WebSocket, me: Attachment, doc: unknown): Promise<void> {
    if (!isBoardDoc(doc)) return send(socket, { t: "error", code: "bad_message" });
    const allowed =
      doc === "office" ||
      // A call's, with someone here on the floor (a call is only ever with them): so made-up boards can't pile up.
      (onCallBoard(doc, me.userId) &&
        this.present().some((socket) => {
          const them = this.attachmentOf(socket).userId;
          return them !== me.userId && doc === callBoard(me.userId, them);
        })) ||
      (me.meeting !== null && doc === `meeting-${me.meeting}`);
    if (!allowed) return send(socket, { t: "board_ticket", doc, ticket: null });
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO boards (doc) VALUES (?)", doc);
    const ticket = await signTicket(
      {
        v: 1,
        room: boardRoom(me.room, doc),
        sub: me.userId,
        name: me.name,
        character: me.character,
        face: me.face ?? "",
        role: me.role,
        cap: 50,
        exp: Date.now() + TICKET_LIFETIME_MS,
      },
      this.env.TICKET_SECRET,
    );
    send(socket, { t: "board_ticket", doc, ticket, path: `/boards/${me.room}/${doc}` });
  }

  /** Who is at a board now, said by the board's object whenever it changes: the floor shows their faces by it. */
  async boardPeople(doc: BoardDoc, people: string[]): Promise<void> {
    if (!isBoardDoc(doc) || !Array.isArray(people)) return;
    const ids = people.filter((id) => typeof id === "string").slice(0, 50);
    const before = this.ctx.storage.sql.exec<{ people: string }>("SELECT people FROM boards WHERE doc = ?", doc).toArray()[0]?.people;
    this.boardOpenedInMeeting(doc, before ? (JSON.parse(before) as string[]) : [], ids);
    this.ctx.storage.sql.exec(
      "INSERT INTO boards (doc, people) VALUES (?, ?) ON CONFLICT (doc) DO UPDATE SET people = excluded.people",
      doc,
      JSON.stringify(ids),
    );
    this.broadcast({ t: "boards", people: this.boardsPeople() });
    // The demo office's boards are anyone's who walks in: once nobody is at one, it's wiped for the next visitors.
    const room = this.roomName();
    if (!ids.length && room && lobbyCopyNumber(room) !== null) this.forgetBoard(doc);
  }

  /** A board let go of after a long time unused (board.ts alarm): off the list, unless someone is at it again. */
  async boardGone(doc: BoardDoc): Promise<void> {
    if (!isBoardDoc(doc)) return;
    this.ctx.storage.sql.exec("DELETE FROM boards WHERE doc = ? AND people = '[]'", doc);
  }

  /**
   * Who is at each board, for the boards someone is at: only people on the
   * floor now (`gone` is leaving it). A board's object says who is at it as it
   * changes, but a connection that ends without a word (a restart, a deploy)
   * would otherwise keep someone "at" a board, green on the wall, for good.
   */
  private boardsPeople(gone?: string): Partial<Record<BoardDoc, string[]>> {
    const here = new Set(this.present().map((socket) => this.attachmentOf(socket).userId));
    if (gone) here.delete(gone);
    const people: Partial<Record<BoardDoc, string[]>> = {};
    for (const row of this.ctx.storage.sql.exec<{ doc: string; people: string }>("SELECT doc, people FROM boards WHERE people != '[]'")) {
      if (!isBoardDoc(row.doc)) continue;
      const ids = (JSON.parse(row.people) as string[]).filter((id) => here.has(id));
      if (ids.length) people[row.doc] = ids;
    }
    return people;
  }

  /** A meeting that ended takes its board with it: the next meeting starts on a clean one. */
  private forgetBoard(doc: BoardDoc): void {
    const room = this.roomName();
    if (!room || !this.ctx.storage.sql.exec("SELECT 1 FROM boards WHERE doc = ?", doc).toArray().length) return;
    this.ctx.storage.sql.exec("DELETE FROM boards WHERE doc = ?", doc);
    this.ctx.waitUntil(
      this.env.BOARD.getByName(boardRoom(room, doc))
        .forget()
        .catch(() => {}),
    );
  }

  private boardObjects(room: string) {
    return this.ctx.storage.sql
      .exec<{ doc: string }>("SELECT doc FROM boards")
      .toArray()
      .filter((row) => isBoardDoc(row.doc))
      .map((row) => this.env.BOARD.getByName(boardRoom(room, row.doc as BoardDoc)));
  }

  private takeAction(me: Attachment): boolean {
    me.actions++;
    return me.actions <= LIMITS.actionsPerSecond;
  }

  /** Getting up from a chair, by standing or by walking off. Chairs have nothing to do with meetings. */
  private leaveSeat(me: Attachment): void {
    if (me.seat === null) return;
    me.seat = null;
    this.broadcast({ t: "stood", id: me.userId }, undefined, me.userId);
  }

  private meetingError(socket: WebSocket, code: MeetingErrorCode): void {
    send(socket, { t: "meeting_error", code });
  }

  /** Joining the main meeting, or one someone started. Any other meeting is left first. */
  private joinMeeting(socket: WebSocket, me: Attachment, meeting: unknown): void {
    if (!this.takeAction(me)) return;
    if (typeof meeting !== "string" || !MEETING_ID.test(meeting)) return this.meetingError(socket, "not_found");
    if (me.meeting === meeting) return;
    if (meeting !== MAIN_MEETING && !this.meetingRow(meeting)) return this.meetingError(socket, "not_found");
    this.enterMeeting(socket, me, meeting);
  }

  /** Someone starts a meeting of their own, joins it, and asks people in. */
  private startMeeting(socket: WebSocket, me: Attachment, message: Extract<ClientMessage, { t: "meeting_start" }>): void {
    if (!this.takeAction(me)) return;
    const id = `m-${randomId(8)}`;
    this.ctx.storage.sql.exec(
      "INSERT INTO meetings (id, name, by_name, created_at) VALUES (?, ?, ?, ?)",
      id,
      cleanMeetingName(message.name),
      me.name,
      Date.now(),
    );
    this.enterMeeting(socket, me, id);
    this.invite(me, message.invite, false);
  }

  private enterMeeting(socket: WebSocket, me: Attachment, meeting: string): void {
    // Out of the old meeting quietly: the list goes out once, with both changes.
    this.leaveMeeting(me, false);
    const members = this.meetingMembers(meeting).map((other) => memberOf(this.attachmentOf(other)));
    // The first in, once the last meeting here has been over a while: it starts with nothing said.
    if (!members.length && Date.now() - this.emptiedAt(meeting) > REJOIN_GRACE_MS) this.clearMeetingChat(meeting);
    me.meeting = meeting;
    me.meetingSince = Date.now();
    me.speaking = false;
    this.remember(socket, me);
    send(socket, { t: "meeting_joined", meeting, members, chat: this.meetingChat(meeting) });
    this.broadcastToMeeting(meeting, { t: "meeting_member_joined", ...memberOf(me) }, me.userId);
    // A camera published while getting ready is told what this meeting watches of it.
    this.syncLayers(meeting);
    // Connected ahead of joining: the others can take your voice straight away.
    if (me.media?.kinds.length) this.broadcastToMeeting(meeting, { t: "sfu", ...tracksOf(me.userId, me.media) }, me.userId);
    for (const other of this.meetingMembers(meeting)) {
      const them = this.attachmentOf(other);
      if (them.userId === me.userId) continue;
      // What they have on first: a muted microphone isn't asked for until it's turned on.
      if (them.flags) sendSfu(socket, { op: "media", userId: them.userId, ...them.flags });
      if (them.media?.kinds.length) sendSfu(socket, tracksOf(them.userId, them.media));
    }
    this.announceMeetings(me.room);
    this.meetingCounted(me.room, meeting);
  }

  private meetingChat(meeting: string): MeetingChatMessage[] {
    return this.ctx.storage.sql
      .exec<{ id: string; sender: string; name: string; text: string; at: number; kind: string | null }>(
        "SELECT id, sender, name, text, at, kind FROM meeting_chat WHERE meeting = ? ORDER BY at DESC LIMIT ?",
        meeting,
        MEETING_CHAT_KEPT,
      )
      .toArray()
      .reverse()
      .map((row) => ({ id: row.id, from: row.sender, name: row.name, text: row.text, at: row.at, ...(row.kind === "board" ? { kind: "board" as const } : {}) }));
  }

  private clearMeetingChat(meeting: string): void {
    this.ctx.storage.sql.exec("DELETE FROM meeting_chat WHERE meeting = ?", meeting);
  }

  /** Said in the meeting you're in: kept while it lasts, and told to everyone in it, you too (so it shows when it's in). */
  private sayInMeeting(me: Attachment, text: unknown): void {
    if (!me.meeting || !this.takeAction(me) || typeof text !== "string") return;
    const clean = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, MEETING_CHAT_MAX);
    if (!clean) return;
    this.postInMeeting(me.meeting, { id: randomId(12), from: me.userId, name: me.name, text: clean, at: Date.now() });
  }

  /** Into a meeting's chat: kept while it lasts (only the newest), and told to everyone in it. */
  private postInMeeting(meeting: string, message: MeetingChatMessage): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO meeting_chat (id, meeting, sender, name, text, at, kind) VALUES (?, ?, ?, ?, ?, ?, ?)",
      message.id,
      meeting,
      message.from,
      message.name,
      message.text,
      message.at,
      message.kind ?? null,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM meeting_chat WHERE meeting = ? AND id NOT IN (SELECT id FROM meeting_chat WHERE meeting = ? ORDER BY at DESC LIMIT ?)",
      meeting,
      meeting,
      MEETING_CHAT_KEPT,
    );
    this.broadcastToMeeting(meeting, { t: "meeting_said", message }, "");
  }

  /**
   * A meeting's board opened when nobody was on it: said in its chat, as who
   * opened it, so everyone in the meeting can follow them there. Not again
   * for someone stepping off it and back within a couple of minutes.
   */
  private boardOpenedInMeeting(doc: BoardDoc, before: string[], now: string[]): void {
    if (!doc.startsWith("meeting-") || before.length || !now.length) return;
    const meeting = doc.slice("meeting-".length);
    const opener = this.meetingMembers(meeting)
      .map((socket) => this.attachmentOf(socket))
      .find((one) => one.userId === now[0]);
    if (!opener) return;
    const last = this.ctx.storage.sql
      .exec<{ at: number }>("SELECT at FROM meeting_chat WHERE meeting = ? AND kind = 'board' ORDER BY at DESC LIMIT 1", meeting)
      .toArray()[0]?.at;
    if (last && Date.now() - last < BOARD_NOTE_AGAIN_MS) return;
    this.postInMeeting(meeting, { id: randomId(12), from: opener.userId, name: opener.name, text: "Opened the board", at: Date.now(), kind: "board" });
  }

  /** A reaction from someone in a meeting, to everyone in it: nothing is kept. */
  private reactInMeeting(me: Attachment, emoji: unknown): void {
    if (!me.meeting || !isMeetingReaction(emoji) || !this.takeAction(me)) return;
    this.broadcastToMeeting(me.meeting, { t: "meeting_reacted", id: me.userId, emoji }, "");
  }

  /** Asks people into the meeting you are in: each hears who, and which meeting. */
  private invite(me: Attachment, to: unknown, counted = true): void {
    if (counted && !this.takeAction(me)) return;
    if (!me.meeting || !Array.isArray(to)) return;
    const name = me.meeting === MAIN_MEETING ? null : (this.meetingRow(me.meeting)?.name ?? null);
    const text = JSON.stringify({ t: "meeting_invited", from: me.userId, fromName: me.name, meeting: me.meeting, name });
    const asked = new Set(to.filter((id): id is string => typeof id === "string" && id !== me.userId).slice(0, MAX_INVITES));
    for (const id of asked) {
      for (const target of this.ctx.getWebSockets(userTag(id))) {
        const them = this.attachmentOf(target);
        if (!them.leaving && them.meeting !== me.meeting) sendText(target, text);
      }
    }
  }

  /** Talking or not, in a meeting: everyone in the room hears it, so the meeting shows who is talking to anyone looking. */
  private setSpeaking(me: Attachment, on: unknown): void {
    me.speakingOps = (me.speakingOps ?? 0) + 1;
    // A stop is never refused: refused, they'd be shown talking until they next spoke.
    if ((on === true && me.speakingOps > LIMITS.speakingPerSecond) || !me.meeting || typeof on !== "boolean" || me.speaking === on) return;
    me.speaking = on;
    me.spokeAt = Date.now();
    this.broadcast({ t: "speaking", id: me.userId, on });
    this.syncLayers(me.meeting);
  }

  /**
   * Cameras that kept a speaker's layers go back to what's watched once their
   * person has been quiet for RECENT_SPEAKER_MS, even if nothing else happens
   * meanwhile: by the room's alarm, so a meeting's talk doesn't keep the room
   * awake. Already set for sooner, that one sets the next.
   */
  private trimLater(at: number): void {
    this.ctx.waitUntil(
      this.ctx.storage.getAlarm().then((set) => {
        if (set === null || set > at) return this.ctx.storage.setAlarm(at);
      }),
    );
  }

  /** The next of them, if any. */
  private nextTrim(): number | null {
    const times = this.present().flatMap((socket) => this.attachmentOf(socket).trimAt ?? []);
    return times.length ? Math.min(...times) : null;
  }

  /**
   * Out of a meeting: their tracks stop, so nobody keeps receiving them, and
   * whoever was watching them is no longer counted as doing so.
   */
  private leaveMeeting(me: Attachment, announce = true): void {
    if (me.meeting === null) return;
    const meeting = me.meeting;
    me.meeting = null;
    me.flags = null;
    this.writeState(`emptied:${meeting}`, String(Date.now()));
    me.speaking = false;
    this.meetingCounted(me.room, meeting);
    if (me.meetingSince !== null) {
      const now = Date.now();
      this.usage.stayed(0, now - uncounted(me, me.meetingSince), 0, now);
      me.meetingSince = null;
    }
    this.closeMedia(me);
    // The others stop counting what they receive of theirs; their clients let it go (or keep it a moment, should
    // they be coming straight back).
    for (const socket of this.meetingMembers(meeting)) this.unpull(socket, (pull) => pull.userId === me.userId);
    this.broadcastToMeeting(meeting, { t: "meeting_member_left", id: me.userId }, me.userId);
    delete me.spokeAt;
    delete me.trimAt;
    this.syncLayers(meeting);
    if (announce) this.announceMeetings(me.room);
  }

  /** Out of their meeting, and what they had open at the SFU closed, a connection made ready ahead of joining too. */
  private letGo(me: Attachment): void {
    this.leaveMeeting(me);
    this.closeMedia(me);
  }

  /**
   * Their media, as the room knows it, let go of. What they send is their
   * client's to close; what they still receive once a grace is over, the room
   * closes (revokeLater): left open, it kept coming to a client out of a
   * meeting the room says they've left.
   */
  private closeMedia(me: Attachment): void {
    if (me.pulls) this.revokeLater(me.pulls);
    me.media = null;
    me.pulls = null;
  }

  private meetingRow(id: string): { name: string | null; by_name: string | null } | undefined {
    return this.ctx.storage.sql
      .exec<{ name: string | null; by_name: string | null }>("SELECT name, by_name FROM meetings WHERE id = ?", id)
      .toArray()[0];
  }

  /**
   * The meetings in this room: the main one always, then the ones people
   * started, oldest first. One nobody is in any more is gone for good.
   */
  private meetingsOf(room: string): MeetingInfo[] {
    const members = new Map<string, MeetingInfo["members"]>();
    for (const socket of this.present()) {
      const them = this.attachmentOf(socket);
      if (!them.meeting) continue;
      const list = members.get(them.meeting) ?? [];
      if (!list.some((one) => one.id === them.userId)) {
        list.push({
          id: them.userId,
          name: them.name,
          character: them.character,
          face: them.face ?? "",
          since: them.meetingSince ?? 0,
          speaking: them.speaking,
        });
      }
      members.set(them.meeting, list);
    }
    const info = (id: string, name: string | null, by: string | null): MeetingInfo => {
      const list = (members.get(id) ?? []).sort((a, b) => a.since - b.since);
      return { id, name, by, startedAt: list[0]?.since ?? null, members: list };
    };

    const started = this.ctx.storage.sql
      .exec<{ id: string; name: string | null; by_name: string | null }>("SELECT id, name, by_name FROM meetings ORDER BY created_at")
      .toArray();
    // One left empty a moment ago stays a little, unlisted: its last person may be coming straight back (a lost media
    // connection is made again by leaving and joining), and joining a meeting that's gone ends it for them.
    const now = Date.now();
    // Just woken, the room may have been restarted, every socket dropped at once: its meetings stay for everyone to come back to.
    const empty = started.filter((row) => !members.has(row.id) && now - this.emptiedAt(row.id) > REJOIN_GRACE_MS && now - this.wokeAt > WAKE_GRACE_MS);
    for (const row of empty) {
      this.ctx.storage.sql.exec("DELETE FROM meetings WHERE id = ?", row.id);
      this.clearMeetingChat(row.id);
      this.ctx.storage.sql.exec("DELETE FROM room_state WHERE key = ?", `emptied:${row.id}`);
      this.forgetBoard(`meeting-${row.id}`);
    }
    return [
      info(MAIN_MEETING, null, null),
      ...started.filter((row) => members.has(row.id)).map((row) => info(row.id, row.name, row.by_name)),
    ];
  }

  /** Everyone in the room gets the meetings whole: small, and never out of step. */
  private announceMeetings(room: string): void {
    this.broadcast({ t: "meetings", meetings: this.meetingsOf(room) });
  }

  /**
   * One-to-one call signalling, passed to one person with the sender added.
   * Asking someone who isn't here (a ring, an answer) hears the call ended. A
   * signal for someone away is dropped instead: their connection may be coming
   * straight back, and ending the call on it ended it for one side only, the
   * one who muted or turned a camera on while the other reconnected. A call
   * with someone who really left ends on each side by itself (CallManager's
   * leftFloor), and what was missed is told again when they're back.
   */
  private relayCall(socket: WebSocket, me: Attachment, message: Record<string, unknown>): void {
    const { kind, to } = message;
    if (!CALL_KINDS.includes(kind as never) || typeof to !== "string") return;
    const targets = this.ctx.getWebSockets(userTag(to)).filter((target) => !this.attachmentOf(target).leaving);
    if (!targets.length) {
      if (kind === "invite" || kind === "accept") send(socket, { t: "call", kind: "end", from: to, fromName: "" });
      return;
    }

    const relayed = JSON.stringify({ t: "call", kind, from: me.userId, fromName: me.name, data: message.data });
    for (const target of targets) sendText(target, relayed);
  }

  /**
   * Meeting media. Each client makes its own SFU requests (sfu-route.ts): the
   * room grants what it may receive, keeps count of it, and tells the meeting
   * who publishes what and has what on. Nothing here waits on the SFU.
   */
  private async sfu(socket: WebSocket, message: Record<string, unknown>): Promise<void> {
    const secret = this.env.TICKET_SECRET;
    switch (message.op) {
      case "grant":
        return this.grant(socket, message);
      case "media": {
        const me = this.attachmentOf(socket);
        if (!me.meeting) return;
        const flags = { mic: message.mic === true, camera: message.camera === true, screen: message.screen === true };
        // The client says it again now and then; the others hear only a change (joiners are told on joining).
        const was = me.flags;
        if (was && was.mic === flags.mic && was.camera === flags.camera && was.screen === flags.screen) return;
        me.flags = flags;
        this.remember(socket, me);
        return this.broadcastToMeeting(me.meeting, { t: "sfu", op: "media", userId: me.userId, ...flags }, me.userId);
      }
      case "tracks": {
        const token = await verifySfu(message.session, "s", secret);
        const kinds = Array.isArray(message.kinds) ? message.kinds : [];
        const me = this.attachmentOf(socket);
        const valid = kinds.length <= MEDIA_KINDS.length && kinds.every((kind) => MEDIA_KINDS.includes(kind)) && new Set(kinds).size === kinds.length;
        if (me.leaving) return;
        if (!token || token.sub !== me.userId || token.room !== me.room || !valid) return sendSfu(socket, { op: "error", code: "bad_request" });
        return this.published(socket, me, token.sid, kinds as MediaKind[]);
      }
      case "pulled": {
        const token = await verifySfu(message.session, "s", secret);
        const me = this.attachmentOf(socket);
        if (me.leaving || !me.meeting) return;
        if (!token || token.sub !== me.userId || token.room !== me.room) return sendSfu(socket, { op: "error", code: "bad_request" });
        // Closed after they left it: the client makes a new one.
        if (this.revoked.has(token.sid)) return sendSfu(socket, { op: "error", code: "revoked" });
        this.cancelRevoke(token.sid);
        const pulls = me.pulls?.sid === token.sid ? me.pulls : { sid: token.sid, subs: (me.pulls?.subs ?? []).filter((pull) => !pull.mid) };
        const items = Array.isArray(message.items) ? (message.items as Record<string, unknown>[]).slice(0, MAX_VIDEO_SUBSCRIPTIONS * 4) : [];
        const failed = Array.isArray(message.failed) ? (message.failed as Record<string, unknown>[]) : [];
        const now = Date.now();
        for (const item of items) {
          if (!isVideoKind(item.kind) || typeof item.userId !== "string" || typeof item.mid !== "string") continue;
          const held = pulls.subs.find((pull) => pull.userId === item.userId && pull.kind === item.kind);
          const quality = qualityOf(item.quality);
          if (held) Object.assign(held, { mid: item.mid, quality, at: now });
          // Back after the room restarted, with what it had: kept, within the cap.
          else if (pulls.subs.length < MAX_VIDEO_SUBSCRIPTIONS) pulls.subs.push({ userId: item.userId, kind: item.kind, mid: item.mid, quality, at: now });
        }
        pulls.subs = pulls.subs.filter((pull) => pull.mid || !failed.some((item) => item.userId === pull.userId && item.kind === pull.kind));
        me.pulls = pulls;
        this.remember(socket, me);
        return this.syncLayers(me.meeting);
      }
      case "unpull": {
        const items = Array.isArray(message.items) ? (message.items as Record<string, unknown>[]) : null;
        this.unpull(socket, (pull) => !items || items.some((item) => item.userId === pull.userId && item.kind === pull.kind), !items);
        const meeting = this.attachmentOf(socket).meeting;
        if (meeting) this.syncLayers(meeting);
        return;
      }
      case "watch": {
        const me = this.attachmentOf(socket);
        const pull = me.pulls?.subs.find((one) => one.userId === message.userId && one.kind === message.kind);
        if (!pull || !VIDEO_QUALITIES.includes(message.quality as VideoQuality) || !me.meeting || pull.quality === message.quality) return;
        pull.quality = message.quality as VideoQuality;
        this.remember(socket, me);
        return this.syncLayers(me.meeting);
      }
      default:
        return sendSfu(socket, { op: "error", code: "bad_request", ...refOf(message) });
    }
  }

  /**
   * A grant to open a session, or to receive those tracks: only from people in
   * their meeting who publish them, voices only past the meeting hours, and no
   * more video than the cap, counting what was granted and not yet reported.
   */
  private async grant(socket: WebSocket, message: Record<string, unknown>): Promise<void> {
    const ref = typeof message.ref === "number" ? message.ref : 0;
    const me = this.attachmentOf(socket);
    if (me.leaving) return;
    const asked = Array.isArray(message.pull) ? (message.pull as Record<string, unknown>[]).slice(0, SUBSCRIBE_BATCH) : null;
    const granted: { userId: string; kind: MediaKind; s: string; q?: VideoQuality }[] = [];
    const refused: { userId: string; kind: MediaKind; code: string }[] = [];
    if (asked) {
      if (!me.meeting) return sendSfu(socket, { op: "error", code: "not_in_meeting", ref });
      const publishers = this.meetingSessions(me.meeting);
      const paused = this.clock()?.usage(Date.now()).paused ?? false;
      const now = Date.now();
      // A grant never used (its answer lost, the client gone quiet) stops counting after a while.
      const pulls = me.pulls ?? { sid: "", subs: [] };
      pulls.subs = pulls.subs.filter((pull) => pull.mid || now - pull.at < RESERVED_FOR_MS);
      for (const want of asked) {
        const kind = want.kind as MediaKind;
        if (typeof want.userId !== "string" || want.userId === me.userId || !MEDIA_KINDS.includes(kind)) continue;
        if (granted.some((one) => one.userId === want.userId && one.kind === kind)) continue;
        const publisher = publishers.get(want.userId);
        if (!publisher?.kinds.includes(kind)) {
          refused.push({ userId: want.userId, kind, code: "no_track" });
          continue;
        }
        if (kind !== "mic") {
          if (paused) {
            refused.push({ userId: want.userId, kind, code: "video_paused" });
            continue;
          }
          // Asked again (the last try failed unreported): the reservation is renewed, not doubled.
          const held = pulls.subs.find((pull) => pull.userId === want.userId && pull.kind === kind);
          if (held) {
            Object.assign(held, { mid: "", at: now });
          } else if (pulls.subs.length >= MAX_VIDEO_SUBSCRIPTIONS) {
            refused.push({ userId: want.userId, kind, code: "too_much_video" });
            continue;
          } else pulls.subs.push({ userId: want.userId, kind, mid: "", quality: qualityOf(want.quality), at: now });
        }
        granted.push({ userId: want.userId, kind, s: publisher.sid, ...(kind === "mic" ? {} : { q: qualityOf(want.quality) }) });
      }
      me.pulls = pulls;
      this.remember(socket, me);
      if (!granted.length) return sendSfu(socket, { op: "error", code: refused[0]?.code ?? "no_tracks", ref });
    }
    const grant = await signSfu(
      {
        k: "g",
        sub: me.userId,
        room: me.room,
        exp: Date.now() + GRANT_LIFETIME_MS,
        ...(asked ? { pull: granted.map(({ userId, kind, s, q }) => ({ u: userId, k: kind, s, ...(q ? { q } : {}) })) } : {}),
      },
      this.env.TICKET_SECRET,
    );
    sendSfu(socket, {
      op: "grant",
      ref,
      grant,
      pull: granted.map(({ userId, kind, s }) => ({ userId, kind, s })),
      ...(refused.length ? { refused } : {}),
    });
  }

  /**
   * What someone publishes now, on the session they proved is theirs. The
   * meeting hears what changed: on a new session, all of it went and came
   * back (what anyone received of the old one is dead).
   */
  private published(socket: WebSocket, me: Attachment, sid: string, kinds: MediaKind[]): void {
    const before = me.media?.sid === sid ? me.media : null;
    const gone = (me.media?.kinds ?? []).filter((kind) => !before || !kinds.includes(kind));
    const added = kinds.filter((kind) => !before?.kinds.includes(kind));
    me.media = { sid, kinds };
    // A camera published anew sends every layer until it is told otherwise.
    if (before?.layers !== undefined && !added.includes("camera")) me.media.layers = before.layers;
    this.remember(socket, me);
    if (!me.meeting) return;
    if (gone.length) this.broadcastToMeeting(me.meeting, { t: "sfu", op: "untracks", userId: me.userId, kinds: gone }, me.userId);
    if (added.length) this.broadcastToMeeting(me.meeting, { t: "sfu", op: "tracks", userId: me.userId, kinds: added, s: sid }, me.userId);
    this.syncLayers(me.meeting);
  }

  /** Lets go of what someone receives through the route, as the room counts it (all of it, and the session, with `all`). */
  private unpull(socket: WebSocket, match: (pull: RoutePull) => boolean, all = false): void {
    const me = this.attachmentOf(socket);
    if (!me.pulls) return;
    if (all) me.pulls = null;
    else me.pulls.subs = me.pulls.subs.filter((pull) => !match(pull));
    this.remember(socket, me);
  }

  /**
   * Closes the video someone still receives through the route after they
   * left, or video was paused: their client lets it go itself (or comes back
   * to it, after a dropped connection), so only what's still there once the
   * grace is over is closed, and the session can't be in the middle of
   * anything of the client's then. Only what was reported has a mid to close.
   */
  private revokeLater(pulls: { sid: string; subs: RoutePull[] }, after = REVOKE_AFTER_MS, socket?: WebSocket): void {
    if (!pulls.sid || !pulls.subs.some((pull) => pull.mid)) return;
    this.cancelRevoke(pulls.sid, true);
    const timer = setTimeout(() => {
      this.revoking.delete(pulls.sid);
      // Paused: only what that socket still has of it.
      const still = socket ? (this.attachmentOf(socket).pulls?.sid === pulls.sid ? this.attachmentOf(socket).pulls!.subs : []) : pulls.subs;
      const mids = still.filter((pull) => pull.mid).map((pull) => pull.mid);
      if (!mids.length) return;
      if (socket) {
        this.unpull(socket, (pull) => mids.includes(pull.mid));
        const meeting = this.attachmentOf(socket).meeting;
        if (meeting) this.syncLayers(meeting);
      } else this.revoked.set(pulls.sid, Date.now());
      for (const [sid, at] of this.revoked) if (Date.now() - at > REVOKED_KEPT_MS) this.revoked.delete(sid);
      this.ctx.waitUntil(this.sfuApi.closeTracks(pulls.sid, mids).catch(() => undefined));
    }, after);
    this.revoking.set(pulls.sid, { timer, paused: !!socket });
  }

  /** A departure's closing called off: they came back to that session. Video paused stays closed (`always` for either). */
  private cancelRevoke(sid: string, always = false): void {
    const pending = this.revoking.get(sid);
    if (!pending || (pending.paused && !always)) return;
    clearTimeout(pending.timer);
    this.revoking.delete(sid);
  }

  private meetingSessions(meeting: string): Map<string, SfuMedia> {
    const sessions = new Map<string, SfuMedia>();
    for (const socket of this.meetingMembers(meeting)) {
      const them = this.attachmentOf(socket);
      if (them.media) sessions.set(them.userId, them.media);
    }
    return sessions;
  }

  private meetingMembers(meeting: string): WebSocket[] {
    return this.present().filter((socket) => this.attachmentOf(socket).meeting === meeting);
  }

  private broadcastToMeeting(meeting: string, message: ServerMessage, exceptUserId: string): void {
    const text = JSON.stringify(message);
    for (const socket of this.meetingMembers(meeting)) {
      if (this.attachmentOf(socket).userId !== exceptUserId) sendText(socket, text);
    }
  }

  private withinLimits(socket: WebSocket, me: Attachment, now: number): boolean {
    const second = Math.floor(now / 1000);
    if (second !== me.second) {
      me.second = second;
      me.moves = 0;
      // A connection's first seconds have room for what a reconnect says again at once (RESTORE_ACTIONS).
      me.actions = now - me.joinedAt < RESTORE_WINDOW_MS ? -RESTORE_ACTIONS : 0;
      me.sfuOps = 0;
      me.speakingOps = 0;
      me.messages = 0;
    }
    me.messages++;

    if (me.messages > LIMITS.messagesPerSecond) {
      this.depart(me);
      this.closeQuietly(socket, CloseCode.TooManyMessages, "too_many_messages", me);
      return false;
    }
    return true;
  }

  /**
   * A client that vanishes without closing isn't noticed straight away. Whenever
   * the room is awake anyway, anyone without a heartbeat or message for 90
   * seconds is let go. No timer is involved. Returns whether anyone was dropped.
   */
  private dropStaleSockets(now: number): boolean {
    if (now - this.sweptAt < SWEEP_EVERY_MS) return false;
    this.sweptAt = now;
    let dropped = false;
    for (const socket of this.ctx.getWebSockets()) {
      const attachment = this.attachmentOf(socket);
      if (attachment.leaving) continue;
      const heartbeat = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0;
      if (now - Math.max(heartbeat, attachment.lastSeenAt) > HEARTBEAT_TIMEOUT_MS) {
        this.depart(attachment);
        this.closeQuietly(socket, 1001, "stale", attachment);
        dropped = true;
      }
    }
    return dropped;
  }

  /** Whether this was a departure the room hadn't already announced. */
  private farewell(socket: WebSocket, code: number): boolean {
    const attachment = this.attachmentOf(socket);
    try {
      socket.close(validCloseCode(code), "closing");
    } catch {
    }
    if (attachment.leaving) return false;

    this.depart(attachment);
    this.endStay(attachment);
    attachment.leaving = true;
    this.remember(socket, attachment);
    return true;
  }

  /** Tells everyone else this person has gone. Leaving the room also leaves their meeting. */
  private depart(attachment: Attachment): void {
    this.letGo(attachment);
    this.broadcast({ t: "player_left", id: attachment.userId }, undefined, attachment.userId);
    // Off the floor is off its boards, as the floor shows them.
    if (this.ctx.storage.sql.exec("SELECT 1 FROM boards WHERE instr(people, ?) > 0", JSON.stringify(attachment.userId)).toArray().length) {
      this.broadcast({ t: "boards", people: this.boardsPeople(attachment.userId) }, undefined, attachment.userId);
    }
    // A desk in the demo office is yours while you're on its floor; what you made of it goes back in its own time.
    if (lobbyCopyNumber(attachment.room) !== null && this.desks.release(attachment.userId)) this.broadcastDesks();
  }

  private nameRoom(room: string): void {
    this.ctx.storage.sql.exec("INSERT OR IGNORE INTO room_state (key, value) VALUES ('name', ?)", room);
  }

  private roomName(): string | null {
    return this.readState("name") ?? null;
  }

  /** Meeting hours: monthly for an office, daily for a lobby copy (docs/pricing.md). */
  private clock(): MeetingClock | null {
    if (this.clockCache) return this.clockCache;
    const room = this.roomName();
    if (!room) return null;
    this.clockCache = new MeetingClock(this.ctx.storage.sql, lobbyCopyNumber(room) === null ? "month" : "day");
    return this.clockCache;
  }

  /** Someone joined or left a meeting: it may have started or stopped counting. */
  private meetingCounted(room: string, meeting: string): void {
    const clock = this.clock();
    const now = Date.now();
    if (clock?.update(meeting, this.meetingMembers(meeting).length, now)) this.clockChanged(room, now);
    if (meeting === MAIN_MEETING) this.tellChatAboutMain(room);
  }

  /**
   * An office's main meeting, for its card in #general (chat.ts): who is in
   * it now, once each. Said whenever that changes, and once when the room
   * first hears from anyone, so a card left open by a restart is closed.
   */
  private tellChatAboutMain(room: string): void {
    if (lobbyCopyNumber(room) !== null) return;
    const here = new Map<string, string>();
    for (const socket of this.meetingMembers(MAIN_MEETING)) {
      const { userId, name } = this.attachmentOf(socket);
      if (!here.has(userId)) here.set(userId, name);
    }
    const people = [...here].map(([id, name]) => ({ id, name }));
    this.ctx.waitUntil(
      this.env.CHAT.getByName(room)
        .mainMeeting(people, Date.now())
        .catch((error: unknown) => console.error("room: couldn't tell chat about the meeting", error)),
    );
  }

  /**
   * After the clock moved on: everyone hears the new total, video pauses the
   * moment the allowance is gone, the room wakes when it next needs to, and an
   * office's total is copied to D1 for its billing page.
   */
  private clockChanged(room: string, now: number): void {
    const clock = this.clock();
    if (!clock) return;
    const usage = clock.usage(now);
    const wasPaused = this.readState("paused") === "1";
    if (usage.paused !== wasPaused) {
      this.writeState("paused", usage.paused ? "1" : "0");
      if (usage.paused) this.pauseVideo();
    }
    this.broadcast({ t: "meeting_usage", usage });
    this.rearm(now);
    if (usage.period === "month") this.ctx.waitUntil(this.writeClock(room, now));
  }

  /** The allowance ran out: every meeting stops receiving cameras and screens; voices carry on. */
  private pauseVideo(): void {
    for (const socket of this.present()) {
      // Their own client lets its video go; what it still has after a moment is closed here.
      const pulls = this.attachmentOf(socket).pulls;
      if (pulls?.subs.length) this.revokeLater(pulls, PAUSE_GRACE_MS, socket);
    }
  }

  /**
   * Tells each camera in the meeting which of its layers anyone watches, so it
   * stops encoding and sending the rest (SfuMeeting turns them off). Twenty
   * people with the meeting in a background tab watch nobody: their cameras
   * send the 180p layer alone, not 720p, 360p and 180p. The lowest layer is
   * always kept, so a new viewer is shown something at once and the SFU has a
   * layer to step down to. Whoever is talking, or talked in the last
   * RECENT_SPEAKER_MS, keeps the layers the stages show a speaker in, as a
   * layer turned back on is forwarded by the SFU only some 8 s later: in a
   * meeting past the grid, all three (the stage puts them in the big card);
   * in one that fits the grid, 360p and 180p (a phone or a board shows the
   * speaker at 360p, and the grid never asks more than that of anyone but the
   * one other person in a meeting of two, who is watched in 720p anyway).
   */
  private syncLayers(meeting: string): void {
    const members = this.meetingMembers(meeting);
    const speakerLayers = members.length > GRID_PEOPLE ? Object.values(RANKED) : [RANKED.medium, RANKED.low];
    const watched = new Map<string, Set<string>>();
    for (const socket of members) {
      const them = this.attachmentOf(socket);
      for (const sub of them.pulls?.subs ?? []) {
        if (sub.kind !== "camera") continue;
        const rids = watched.get(sub.userId) ?? new Set<string>();
        rids.add(RANKED[sub.quality]);
        watched.set(sub.userId, rids);
      }
    }
    const now = Date.now();
    for (const socket of members) {
      const me = this.attachmentOf(socket);
      const trimAt = me.trimAt;
      delete me.trimAt;
      if (!me.media?.kinds.includes("camera")) {
        if (trimAt !== undefined) this.remember(socket, me);
        continue;
      }
      const recent = !me.speaking && me.spokeAt !== undefined && now - me.spokeAt < RECENT_SPEAKER_MS;
      const wanted = new Set([...(watched.get(me.userId) ?? []), RANKED.low]);
      // Only someone whose camera would send less once they've been quiet a while is looked at again then.
      if (recent && speakerLayers.some((rid) => !wanted.has(rid))) {
        me.trimAt = me.spokeAt! + RECENT_SPEAKER_MS;
        this.trimLater(me.trimAt);
      }
      if (me.trimAt !== trimAt) this.remember(socket, me);
      const rids = [...(me.speaking || recent ? new Set([...wanted, ...speakerLayers]) : wanted)].sort();
      const before = me.media.layers;
      if (before === rids.join("")) continue;
      me.media.layers = rids.join("");
      this.remember(socket, me);
      sendSfu(socket, { op: "layers", kind: "camera", rids });
      // Before the first word, the camera sends every layer it publishes: nothing comes back on.
      const back = before === undefined ? [] : rids.filter((rid) => !before.includes(rid));
      // Its viewers ask for it again once the SFU forwards it, some 8 s later (SfuMeeting).
      if (back.length) this.broadcastToMeeting(meeting, { t: "sfu", op: "layers_back", userId: me.userId, rids: back }, me.userId);
    }
  }

  /** The office's hours this month, for the API to show; a missed write is caught up by the next. */
  private async writeClock(room: string, now: number): Promise<void> {
    const clock = this.clock();
    if (!clock) return;
    clock.settle(now);
    const write = this.env.DB.prepare(
      `INSERT INTO usage_monthly (office_id, period, meeting_seconds, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (office_id, period) DO UPDATE SET meeting_seconds = excluded.meeting_seconds, updated_at = excluded.updated_at`,
    );
    // A period with nothing in it isn't written: an office's first month would otherwise get an empty last month.
    const totals = clock.periodTotals(now).filter((total, index) => index === 1 || total.seconds > 0);
    await this.env.DB.batch(totals.map(({ key, seconds }) => write.bind(room, key, seconds, now))).catch((error) =>
      console.error("meeting hours write failed", room, error),
    );
  }

  /** Woken by the clock: settle up, and pause video if the allowance just ran out. */
  async alarm(): Promise<void> {
    const room = this.roomName();
    if (!room) return;
    const now = Date.now();
    // Only for cameras to stop sending what they sent while their person talked: nothing else is due yet.
    const trim = this.nextTrim();
    if (trim !== null && trim <= now) {
      for (const meeting of new Set(this.present().map((socket) => this.attachmentOf(socket)).filter((me) => (me.trimAt ?? Infinity) <= now).map((me) => me.meeting))) {
        if (meeting) this.syncLayers(meeting);
      }
    }
    const due = this.readState("wake_at");
    if (due !== undefined && now < Number(due)) return this.wakeAt(Number(due), now);
    this.countHour(room, now);
    // Anyone gone quiet without closing is let go first: a meeting of people no longer there mustn't keep counting
    // its hours, or keep the room waking for it.
    if (this.dropStaleSockets(now)) await this.headcountChanged(room);
    // The demo office's desks: each change made long enough ago goes back, as if its owner put it back.
    if (lobbyCopyNumber(room) !== null) {
      for (const key of this.pieces.expire(now - LOBBY_PIECE_MS)) this.broadcast({ t: "piece", key, change: null, by: "" });
    }
    const clock = this.clock();
    if (clock) {
      // A restart lets go of every socket without their departures: a meeting no one is in any more stops counting.
      for (const meeting of clock.counting()) clock.update(meeting, this.meetingMembers(meeting).length, now);
      clock.settle(now);
      this.clockChanged(room, now);
    } else this.rearm(now);
  }

  /** The room's one alarm, for whatever comes first: the meeting clock's next turn, a demo office change going back, or, with people here, the hour. */
  private rearm(now: number): void {
    const room = this.roomName();
    const oldest = room && lobbyCopyNumber(room) !== null ? this.pieces.oldest() : null;
    const wakes = [this.clock()?.nextWake(now) ?? null, oldest === null ? null : oldest + LOBBY_PIECE_MS, this.people().length ? now - (now % HOUR_MS) + HOUR_MS : null].filter((at): at is number => at !== null);
    if (!wakes.length) return;
    const at = Math.max(Math.min(...wakes), now + 1000);
    this.writeState("wake_at", String(at));
    this.wakeAt(at, now);
  }

  /** Sets the alarm for `at`, or for a camera's layers when those come first (trimLater). */
  private wakeAt(at: number, now: number): void {
    this.ctx.waitUntil(this.ctx.storage.setAlarm(Math.max(Math.min(at, this.nextTrim() ?? Infinity), now + 1000)));
  }

  /** The office's plan changed (from the API): its hours take effect straight away. */
  async setMeetingAllowance(officeId: string, hours: number): Promise<void> {
    this.nameRoom(officeId);
    const now = Date.now();
    // Said by the API now: a ticket issued before this, with the old plan's hours, doesn't undo it.
    this.writeState("allowance_at", String(now));
    const clock = this.clock();
    if (clock?.setAllowance(hours)) this.clockChanged(officeId, now);
  }

  /** Whether a ticket was issued after the API last said the office's hours (so its hours are the newer word). */
  private ticketNewerThanAllowance(ticket: RoomTicket): boolean {
    const at = Number(this.readState("allowance_at") ?? 0);
    return !issuedBefore(ticket, at || undefined);
  }

  private async headcountChanged(room: string): Promise<void> {
    const now = Date.now();
    const present = this.people().length;
    if (this.usage.due(present, now)) this.ctx.waitUntil(this.usage.flush(room, present, now));
  }

  /**
   * A call on the floor started, ended, or its video came or went. Only
   * counted, for knowing what calls cost (docs/costs.md); nothing is limited by it.
   */
  private callUsage(me: Attachment, call: boolean, video: boolean, now: number): void {
    this.closeCallTime(me, now);
    me.callSince = call ? now : null;
    me.videoSince = call && video ? now : null;
  }

  private closeCallTime(me: Attachment, now: number): void {
    if (!me.callSince) return;
    this.usage.called(now - uncounted(me, me.callSince), me.videoSince ? now - uncounted(me, me.videoSince) : 0, now);
    me.callSince = null;
    me.videoSince = null;
  }

  /**
   * On the hour, while people are here: their time so far is counted and
   * written, so each day's row holds what happened that day. Counted only as
   * they left, a call overnight was all the next day's, and a restart, which
   * lets go of sockets without their departures, lost the whole stay.
   */
  private countHour(room: string, now: number): void {
    const hour = now - (now % HOUR_MS);
    const people = this.people();
    let counted = false;
    for (const socket of people) {
      const me = this.attachmentOf(socket);
      const upToHour = (since: number | null | undefined) => (since ? Math.max(0, hour - uncounted(me, since)) : 0);
      const stayed = upToHour(me.joinedAt);
      if (!stayed) continue;
      counted = true;
      this.usage.stayed(stayed, upToHour(me.meetingSince), people.length, now);
      this.usage.called(upToHour(me.callSince), upToHour(me.videoSince), now);
      this.usage.was(me.userId, dayOf(hour - 1));
      me.countedAt = hour;
      this.remember(socket, me);
    }
    // At midnight, the hour just over is the day before's.
    if (counted) this.ctx.waitUntil(this.usage.flush(room, people.length, now, dayOf(hour - 1)));
  }

  /** Counts this person's time in the room, once, as their socket ends. */
  private endStay(attachment: Attachment): void {
    if (attachment.agent) return;
    const now = Date.now();
    this.closeCallTime(attachment, now);
    // Everyone else still here, plus the one leaving: how full the room was.
    const others = this.people().filter((socket) => this.attachmentOf(socket).userId !== attachment.userId);
    this.usage.stayed(now - uncounted(attachment, attachment.joinedAt), 0, others.length + 1, now);
    this.usage.was(attachment.userId, dayOf(now));
    this.ctx.waitUntil(this.noteActive(attachment.room, attachment.userId, now));
  }

  /**
   * Someone came onto the floor or left it: they, and the office (the lobby
   * isn't one), were around just now. Without this, someone on the floor all
   * day, or an office busy since its last hourly write, looks hours idle.
   */
  private async noteActive(room: string, userId: string, now: number): Promise<void> {
    const writes = [markPersonActive(this.env.DB, userId, now)];
    if (lobbyCopyNumber(room) === null) writes.push(markActive(this.env.DB, room, now));
    await this.env.DB.batch(writes).catch((error: unknown) => console.error("activity write failed", room, error));
  }

  /** Someone walked into the public lobby. Offices never report who comes in. */
  private reportToDiscord(room: string, name: string, character: string, whereHeader: string | null): void {
    const lobby = lobbyCopyNumber(room);
    if (lobby === null) return;
    let where: Whereabouts = {};
    try {
      where = whereHeader ? JSON.parse(decodeURIComponent(whereHeader)) : {};
    } catch {
      // Only the Worker sets it; a bad one just means "somewhere".
    }
    const request = this.reporter.report({ kind: "lobby_join", name, character, lobby, where });
    if (request) this.ctx.waitUntil(request);
  }

  private closeQuietly(socket: WebSocket, code: number, reason: string, attachment = this.attachmentOf(socket)): void {
    if (!attachment.leaving) this.endStay(attachment);
    attachment.leaving = true;
    this.remember(socket, attachment);
    try {
      socket.close(code, reason);
    } catch {
    }
  }

  private present(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => !this.attachmentOf(socket).leaving);
  }

  /** Who's here that's a person: what a floor's limit and its usage count. Agents are on top. */
  private people(): WebSocket[] {
    return this.present().filter((socket) => !this.attachmentOf(socket).agent);
  }

  private broadcast(message: ServerMessage, except?: WebSocket, exceptUserId?: string): void {
    const text = JSON.stringify(message);
    for (const socket of this.present()) {
      if (socket === except) continue;
      if (exceptUserId !== undefined && this.attachmentOf(socket).userId === exceptUserId) continue;
      sendText(socket, text);
    }
  }
}

function userTag(userId: string): string {
  return `user:${userId}`;
}

function playerState(attachment: Attachment): PlayerState {
  return {
    id: attachment.userId,
    name: attachment.name,
    character: attachment.character,
    face: attachment.face ?? "",
    x: attachment.x,
    y: attachment.y,
    status: attachment.status,
    guest: attachment.guest,
    ...(attachment.agent ? { agent: attachment.agent } : {}),
    seat: attachment.seat,
    note: liveNote(attachment.note),
    ...(attachment.listening ? { listening: true } : {}),
    ...(liveBusy(attachment.calendar) ? { calendar: attachment.calendar } : {}),
  };
}

function sendSfu(socket: WebSocket, message: SfuServerMessage): void {
  send(socket, { t: "sfu", ...message });
}

/** Video someone receives, as the room counts it (Attachment.pulls). */
type RoutePull = { userId: string; kind: VideoKind; mid: string; quality: VideoQuality; at: number };
/** A grant not reported on (used or failed) within this long stops counting against the cap. */
const RESERVED_FOR_MS = GRANT_LIFETIME_MS * 2;
/** How long after someone left the video they still receive is closed: a dropped connection comes back to it sooner. */
const REVOKE_AFTER_MS = 30_000;
/** ...and after video was paused: their client lets go of it at once. */
const PAUSE_GRACE_MS = 10_000;
const REVOKED_KEPT_MS = 10 * 60_000;
/** Meetings left empty are kept this long after the room starts or wakes, for a restarted room's people to come back. */
const WAKE_GRACE_MS = 60_000;
/** Layers named a, b, c: the SFU steps down through them in that order, where h, m, l went from 720p straight to 180p. */
const RANKED = LAYER_RID;
/** What someone publishes in a meeting (Attachment.media). */
type SfuMedia = NonNullable<Attachment["media"]>;
/** How long after talking someone's camera keeps every layer (syncLayers). */
const RECENT_SPEAKER_MS = 60_000;
/** Up to this many people, the meeting stage is a grid with no big card (GRID_MOST.stage in meetingStage.ts, plus you). */
const GRID_PEOPLE = 9;
/** A meeting's board noted in its chat once in this long, however often it's left and opened again. */
const BOARD_NOTE_AGAIN_MS = 2 * 60 * 1000;

/** The request's `ref`, to send back with its reply. */
function refOf(message: Record<string, unknown>): { ref?: number } {
  return typeof message.ref === "number" ? { ref: message.ref } : {};
}

function stringList(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return null;
  return value.every((item) => typeof item === "string") ? (value as string[]) : null;
}

function cleanMeetingName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MEETING_NAME_MAX)
    .trim();
  return name || null;
}

function randomId(length: number): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

function memberOf(attachment: Attachment): MeetingMember {
  return { id: attachment.userId, name: attachment.name };
}

function send(socket: WebSocket, message: ServerMessage): void {
  sendText(socket, JSON.stringify(message));
}

function sendText(socket: WebSocket, text: string): void {
  try {
    socket.send(text);
  } catch {
    // The close event will clean this socket up.
  }
}

/** Where the client asks to appear, and whether it's arriving (rather than coming back after a dropped connection). */
function spawnFrom(header: string | null, floor: Floor): { x: number; y: number; arrive: boolean } {
  const [x, y, arrive] = (header ?? "").split(",").map(Number);
  return { ...(isInsideMap(x, y, floor) ? { x, y } : DEFAULT_SPAWN), arrive: arrive === 1 };
}

/** A change shaped as one: taken away, or an item in its place; nothing else rides along. */
function isPieceChange(change: unknown): change is PieceChange | null {
  if (change === null) return true;
  if (!change || typeof change !== "object" || Array.isArray(change)) return false;
  const entries = Object.entries(change);
  if (entries.length !== 1) return false;
  const [name, value] = entries[0];
  return name === "hidden" ? value === true : name === "item" && typeof value === "string" && value.length <= 60;
}

function parse(raw: string | ArrayBuffer): ClientMessage | null {
  if (typeof raw !== "string") return null;
  try {
    const message = JSON.parse(raw) as ClientMessage;
    return message && typeof message === "object" && typeof message.t === "string" ? message : null;
  } catch {
    return null;
  }
}

/** 1005 and 1006 can't be sent in a close frame; anything else outside the allowed range is replaced. */
function validCloseCode(code: number): number {
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}

const isVideoKind = (kind: unknown): kind is VideoKind => kind === "camera" || kind === "screen";

/** Someone's published tracks, as the meeting is told of them, with the session they're on. */
function tracksOf(userId: string, media: SfuMedia): Extract<SfuServerMessage, { op: "tracks" }> {
  return { op: "tracks", userId, kinds: media.kinds, s: media.sid };
}
