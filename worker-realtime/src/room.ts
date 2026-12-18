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
} from "shared-protocol";

/** Where a membership taken away lately is remembered, by person (issuedBefore). */
const revokedKey = (userId: string) => `revoked:${userId}`;
import { Reporter } from "./discord";
import { readTicket, ROOM_HEADER, SPAWN_HEADER, TICKET_HEADER, WHERE_HEADER } from "./headers";
import { lobbyCopyNumber } from "./lobby";
import { Desks } from "./desks";
import { Pieces } from "./pieces";
import { MeetingClock } from "./meeting-clock";
import { SfuApi, SfuError, type SfuTrack } from "./sfu";
import { markActive, markPersonActive, Usage } from "./usage";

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
  // A whole stage relaid at once: a quality change for each of the videos it shows (MAX_VIDEO_SUBSCRIPTIONS), a
  // subscribe and a media note, with room to spare. Answers and letting go aren't counted (FREEING_OPS).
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
  /** Since when they've been in a call on the floor, and seeing video in it, as they report (docs/costs.md). */
  callSince?: number | null;
  videoSince?: number | null;
  /**
   * This person's SFU session while in a meeting: the tracks they publish, and
   * the ones they are sent (by our side's mid), so the room can cap their video.
   */
  media: (SfuSession & {
    tracks: { mid: string; kind: MediaKind }[];
    /** The camera layers they were last told someone watches (syncLayers). */
    layers?: string;
  }) | null;
  /**
   * What they receive, on a session of its own, for a client that keeps one
   * apart (`recv` on its SFU messages): broken, only this goes, and what they
   * send stays, where twenty others had to ask for it again. `gen` is the
   * client's number for that connection.
   */
  recv?: (SfuSession & { gen: number }) | null;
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

/**
 * One workspace room, or one copy of the public lobby.
 *
 * Built for hibernation: everything needed after waking up lives in the
 * WebSocket attachments or the room's SQLite, and the few timers (meetings'
 * layers, offers awaiting an answer) only matter while people are active. The
 * heartbeat is answered by the runtime without waking the room.
 */
export class Room extends DurableObject<Env> {
  /**
   * Attachments as they are right now. Reading one back from the socket costs a
   * deserialize, and a broadcast reads every socket's, so they are kept here
   * and only written back when something worth surviving hibernation changes.
   */
  private readonly attachments = new WeakMap<WebSocket, Attachment>();
  /** Whose socket each attachment is, so work on someone's SFU session can wait its turn (queueSfu). */
  private readonly sockets = new WeakMap<Attachment, WebSocket>();
  /** Each person's SFU work so far, so the next waits for it (queueSfu). */
  private readonly sfuQueues = new WeakMap<WebSocket, Promise<void>>();
  /** Each person's own SFU requests not yet done (SFU_BACKLOG). */
  private readonly sfuBacklog = new WeakMap<WebSocket, number>();
  /** An offer sent to someone and not answered yet (offered). */
  private readonly unanswered = new WeakMap<WebSocket, OfferGate>();
  /** Each socket's latest receiving connection, as soon as it's heard of (before its messages' turn), and whether the room found it broken. */
  private readonly recvGens = new WeakMap<WebSocket, { gen: number; broken: boolean }>();
  /** When each meeting was last left (by anyone): one left empty is kept a moment (REJOIN_GRACE_MS). */
  /** When each person last started or stopped talking: who the stages are about to show big. */
  private readonly spokeAt = new Map<string, number>();
  /** Layers just turned back on for each camera, asked for again once the SFU forwards them (askAgainLater). */
  private readonly layersUp = new Map<string, { rids: Set<string>; timer: ReturnType<typeof setTimeout> }>();
  /** A meeting's next look at its layers, once its last speaker stops counting as recent (forgetSpeakerLater). */
  private readonly speakerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** When the room last looked for sockets that went quiet, in memory only. */
  private sweptAt = 0;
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
    return this.present().length;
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
      this.sockets.set(attachment, socket);
    }
    return attachment;
  }

  /** Keeps an attachment through hibernation. Only state that must outlive it needs this. */
  private remember(socket: WebSocket, attachment: Attachment): void {
    this.attachments.set(socket, attachment);
    this.sockets.set(attachment, socket);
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

    if (this.present().length >= ticket.cap) {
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

    const others = this.present().map((socket) => playerState(this.attachmentOf(socket)));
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
      sfuRecv: true,
    });
    this.broadcast({ t: "player_joined", player: playerState(attachment), ...(announced ? { arrived: true } : {}) }, server);
    if (renamed) this.broadcastDesks(server);
    this.reportToDiscord(room, attachment.name, attachment.character, request.headers.get(WHERE_HEADER));
    this.ctx.waitUntil(this.noteActive(room, ticket.sub, now));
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
        // An answer or a letting go is never refused: refused, an offer stays unanswered (and the SFU refuses
        // the session after it), or media let go of keeps coming. The rest is refused out loud, so what waits on it moves on.
        const freeing = FREEING_OPS.has(request.op as string);
        if (!freeing) me.sfuOps++;
        // SFU calls wait on the network, and other messages from this person may
        // be handled meanwhile, so save first and let the handler re-read.
        this.remember(socket, me);
        const backlog = this.sfuBacklog.get(socket) ?? 0;
        if (!freeing && (me.sfuOps > LIMITS.sfuOpsPerSecond || backlog >= SFU_BACKLOG)) {
          return sendSfu(socket, { op: "error", code: "too_many", ...refOf(request) });
        }
        this.sfuBacklog.set(socket, backlog + 1);
        try {
          await this.sfu(socket, request);
        } finally {
          this.sfuBacklog.set(socket, (this.sfuBacklog.get(socket) ?? 1) - 1);
        }
        return;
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

    const taken = this.present().some((other) => {
      const them = this.attachmentOf(other);
      return them.userId !== me.userId && them.seat === seat;
    });
    const owner = this.desks.ownerOf(seat);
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
    if (me.media?.tracks.length) {
      this.broadcastToMeeting(meeting, { t: "sfu", op: "tracks", userId: me.userId, kinds: me.media.tracks.map((track) => track.kind) }, me.userId);
    }
    for (const other of this.meetingMembers(meeting)) {
      const them = this.attachmentOf(other);
      if (them.userId === me.userId) continue;
      // What they have on first: a muted microphone isn't asked for until it's turned on.
      if (them.flags) sendSfu(socket, { op: "media", userId: them.userId, ...them.flags });
      if (them.media?.tracks.length) {
        sendSfu(socket, { op: "tracks", userId: them.userId, kinds: them.media.tracks.map((track) => track.kind) });
      }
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
    this.spokeAt.set(me.userId, Date.now());
    this.broadcast({ t: "speaking", id: me.userId, on });
    this.syncLayers(me.meeting);
    if (!on) this.forgetSpeakerLater(me.meeting);
  }

  /**
   * Someone stopped talking: once RECENT_SPEAKER_MS has passed, the meeting's
   * layers are worked out again, so theirs go back to what's watched even if
   * nothing else happens meanwhile. One timer a meeting, started again by each stop.
   */
  private forgetSpeakerLater(meeting: string) {
    const pending = this.speakerTimers.get(meeting);
    if (pending !== undefined) clearTimeout(pending);
    this.speakerTimers.set(
      meeting,
      setTimeout(() => {
        this.speakerTimers.delete(meeting);
        this.syncLayers(meeting);
      }, RECENT_SPEAKER_MS + 1000),
    );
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
      this.usage.stayed(0, now - me.meetingSince, 0, now);
      me.meetingSince = null;
    }
    if (me.media || me.recv) {
      this.closeMedia(me);
      this.broadcastToMeeting(meeting, { t: "sfu", op: "gone", userId: me.userId }, me.userId);
    }
    // What the others received of theirs is closed now: their unsubscribe would find nothing left to close.
    for (const socket of this.meetingMembers(meeting)) this.closeSubs(socket, (sub) => sub.userId === me.userId);
    this.broadcastToMeeting(meeting, { t: "meeting_member_left", id: me.userId }, me.userId);
    this.spokeAt.delete(me.userId);
    this.syncLayers(meeting);
    if (announce) this.announceMeetings(me.room);
  }

  /** Out of their meeting, and what they had open at the SFU closed, a connection made ready ahead of joining too. */
  private letGo(me: Attachment): void {
    this.leaveMeeting(me);
    this.closeMedia(me);
  }

  /**
   * Everything this person has open at the SFU, closed: what they send and
   * what they receive. Left open, what they receive kept coming to a client
   * that kept its connection, out of a meeting the room says they've left.
   */
  private closeMedia(me: Attachment): void {
    const open = new Map<string, string[]>();
    for (const { session } of receivingSessions(me)) open.set(session.sessionId, (session.subs ?? []).map((sub) => sub.mid));
    if (me.media) open.get(me.media.sessionId)!.push(...me.media.tracks.map((track) => track.mid));
    me.media = null;
    me.recv = null;
    const socket = this.sockets.get(me);
    for (const [sessionId, mids] of open) {
      if (!mids.length) continue;
      if (socket) this.closeLater(socket, sessionId, mids);
      else this.ctx.waitUntil(this.sfuApi.closeTracks(sessionId, mids).catch(() => undefined));
    }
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
    const empty = started.filter((row) => !members.has(row.id) && now - this.emptiedAt(row.id) > REJOIN_GRACE_MS);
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
   * One person's SFU requests, one after another. The browser sends its answer
   * to an offer and its next request back to back; handled at once, the SFU got
   * a new track while still waiting for that answer, refused it, and could leave
   * the session stuck.
   */
  private sfu(socket: WebSocket, message: Record<string, unknown>): Promise<void> {
    // News for the meeting, not a request to the SFU: queued, a camera switched on showed only after whatever
    // the SFU was still answering.
    if (message.op === "media") return this.sfuStep(socket, message);
    const gen = recvGenOf(message);
    if (gen !== undefined) {
      const known = this.recvGens.get(socket);
      if (!known || gen > known.gen) {
        this.recvGens.set(socket, { gen, broken: false });
        // The connection that offer went to is closed: no answer is coming.
        if (known) this.unanswered.get(socket)?.giveUp();
      }
    }
    // The queue is waiting for this answer, so it can't wait in the queue.
    const gate = message.op === "answer" ? this.unanswered.get(socket) : undefined;
    if (gate && gate.gen === gen) {
      gate.hold();
      return this.sfuStep(socket, message).finally(gate.open);
    }
    // A connection given up has no answer coming.
    if (message.op === "drop") {
      this.unanswered.get(socket)?.giveUp();
      return this.queueSfu(socket, () => this.sfuStep(socket, message), false);
    }
    return this.queueSfu(socket, () => this.sfuStep(socket, message));
  }

  /**
   * Runs SFU work for this person after their earlier work, and after their
   * answer to an offer still out (`afterAnswer`): the SFU refuses anything on a
   * session whose offer is unanswered. Each SFU request fails by itself if it hangs (sfu.ts).
   */
  private queueSfu(socket: WebSocket, work: () => Promise<void>, afterAnswer = true): Promise<void> {
    const before = this.sfuQueues.get(socket) ?? Promise.resolve();
    const step = before.then(() => (afterAnswer ? this.unanswered.get(socket)?.answered : undefined)).then(work);
    const done = step.catch(() => {});
    this.sfuQueues.set(socket, done);
    this.ctx.waitUntil(done);
    return step;
  }

  /** Meeting media through the SFU. The room decides who may publish and watch what, and how much. */
  private async sfuStep(socket: WebSocket, message: Record<string, unknown>): Promise<void> {
    const me = this.attachmentOf(socket);
    // Gone while it waited its turn: what it set up would belong to no one.
    if (me.leaving) return;
    const joined = me.meeting;
    const ref = refOf(message);
    // Getting ready to join, only the connection can be set up.
    if (!joined && !READY_OPS.has(message.op as string)) return sendSfu(socket, { op: "error", code: "not_in_meeting", ...ref });
    const meeting = joined as string;
    const gen = recvGenOf(message);
    if (gen !== undefined) {
      const known = this.recvGens.get(socket);
      // For a receiving connection since replaced, or found broken: the client asks again on its new one.
      if (known && (gen < known.gen || known.broken)) return;
      // Replaced: the client closed the old one, which ends its session.
      if (me.recv && me.recv.gen !== gen) {
        me.recv = null;
        this.remember(socket, me);
      }
    }

    try {
      switch (message.op) {
        case "publish":
          return await this.sfuPublish(socket, joined, message);
        case "drop": {
          if (!me.media && !me.recv) return;
          const kinds = me.media?.tracks.map((track) => track.kind) ?? [];
          if (joined && kinds.length) this.broadcastToMeeting(joined, { t: "sfu", op: "untracks", userId: me.userId, kinds }, me.userId);
          this.closeMedia(me);
          this.remember(socket, me);
          return;
        }
        case "unpublish":
          return await this.sfuUnpublish(socket, meeting, message);
        case "subscribe":
          return await this.sfuSubscribe(socket, meeting, message, gen);
        case "unsubscribe": {
          const mids = stringList(message.mids, 20);
          if (!mids || !sessionOf(me, gen)) return sendSfu(socket, { op: "error", code: "bad_request", ...recvTag(gen) });
          // The room may have closed some already (video paused, or their sender left).
          this.closeSubs(socket, (sub) => mids.includes(sub.mid));
          return;
        }
        case "answer": {
          const session = sessionOf(me, gen);
          if (typeof message.sdp !== "string" || !session) return sendSfu(socket, { op: "error", code: "bad_request", ...recvTag(gen) });
          return await this.sfuApi.renegotiate(session.sessionId, message.sdp);
        }
        case "media": {
          const flags = { mic: message.mic === true, camera: message.camera === true, screen: message.screen === true };
          const fresh = this.attachmentOf(socket);
          if (fresh.meeting !== meeting) return;
          // The client says it again now and then; the others hear only a change (joiners are told on joining).
          const was = fresh.flags;
          if (was && was.mic === flags.mic && was.camera === flags.camera && was.screen === flags.screen) return;
          fresh.flags = flags;
          this.remember(socket, fresh);
          return this.broadcastToMeeting(meeting, { t: "sfu", op: "media", userId: fresh.userId, ...flags }, fresh.userId);
        }
        case "quality":
          return await this.sfuQuality(socket, meeting, message, gen);
        default:
          return sendSfu(socket, { op: "error", code: "bad_request", ...ref });
      }
    } catch (error) {
      if (!(error instanceof SfuError)) throw error;
      // The SFU's offer, or whether it took the answer, lost on the way: that session can't be trusted again
      // (Cloudflare's own advice). Nor can one whose answer never went (sfu_busy): its offer stays unanswered.
      // A receiving one is cheap to replace, so it is, at once, rather than asked again and refused until the
      // client gave up the whole meeting connection. A subscribe that never went changed nothing, and is asked again.
      const known = gen === undefined ? undefined : this.recvGens.get(socket);
      const lost = error.code === "sfu_timeout" ? message.op === "subscribe" || message.op === "answer" : error.code === "sfu_busy" && message.op === "answer";
      if (known?.gen === gen && lost) {
        known!.broken = true;
        return sendSfu(socket, { op: "error", code: "session_error", ...ref, ...recvTag(gen) });
      }
      sendSfu(socket, { op: "error", code: error.code, ...ref, ...recvTag(gen) });
    } finally {
      if (joined && LAYER_OPS.has(message.op as string)) this.syncLayers(joined);
    }
  }

  /**
   * Publishing your mic and camera slots before you join (`meeting` null) sets
   * up the connection ahead; the meeting you then join is told of them
   * (enterMeeting).
   */
  private async sfuPublish(socket: WebSocket, meeting: string | null, message: Record<string, unknown>): Promise<void> {
    const tracks = Array.isArray(message.tracks) ? (message.tracks as { mid?: unknown; kind?: unknown }[]) : [];
    const ref = refOf(message);
    const valid =
      typeof message.sdp === "string" &&
      tracks.length > 0 &&
      tracks.length <= MEDIA_KINDS.length &&
      tracks.every((track) => typeof track.mid === "string" && MEDIA_KINDS.includes(track.kind as MediaKind)) &&
      new Set(tracks.map((track) => track.kind)).size === tracks.length;
    if (!valid || (!meeting && tracks.some((track) => track.kind === "screen"))) return sendSfu(socket, { op: "error", code: "bad_request", ...ref });
    const published = tracks.map((track) => ({ mid: track.mid as string, kind: track.kind as MediaKind }));

    const sessionId = await this.sessionFor(socket);
    const result = await this.sfuApi.newTracks(
      sessionId,
      published.map((track) => ({ location: "local" as const, mid: track.mid, trackName: track.kind })),
      message.sdp as string,
    );

    const me = this.attachmentOf(socket);
    // They left the meeting while the SFU answered, or dropped this connection. Joining meanwhile is fine.
    if ((meeting && me.meeting !== meeting) || me.media?.sessionId !== sessionId) {
      await this.sfuApi.closeTracks(
        sessionId,
        published.map((track) => track.mid),
      );
      return;
    }
    // Only what the SFU took is announced. Its answer covers those, and goes back either way.
    const taken = published.filter((_, index) => !result.tracks?.[index]?.errorCode);
    if (!taken.length || !result.sessionDescription) {
      return sendSfu(socket, { op: "error", code: result.tracks?.find((track) => track.errorCode)?.errorCode ?? "sfu_error", ...ref });
    }
    const kinds = taken.map((track) => track.kind);
    const failed = published.filter((track) => !kinds.includes(track.kind)).map((track) => track.kind);
    me.media!.tracks = me.media!.tracks.filter((track) => !kinds.includes(track.kind)).concat(taken);
    // A camera published anew sends every layer until it is told otherwise.
    if (kinds.includes("camera")) delete me.media!.layers;
    this.remember(socket, me);

    sendSfu(socket, { op: "published", sdp: result.sessionDescription.sdp, ...ref, ...(failed.length ? { failed } : {}) });
    if (me.meeting) this.broadcastToMeeting(me.meeting, { t: "sfu", op: "tracks", userId: me.userId, kinds }, me.userId);
  }

  private async sfuUnpublish(socket: WebSocket, meeting: string, message: Record<string, unknown>): Promise<void> {
    const kinds = Array.isArray(message.kinds) ? (message.kinds.filter((kind) => MEDIA_KINDS.includes(kind)) as MediaKind[]) : [];
    const me = this.attachmentOf(socket);
    if (!me.media || !kinds.length) return sendSfu(socket, { op: "error", code: "bad_request" });

    const closing = me.media.tracks.filter((track) => kinds.includes(track.kind));
    if (!closing.length) return;
    me.media.tracks = me.media.tracks.filter((track) => !kinds.includes(track.kind));
    this.remember(socket, me);
    this.broadcastToMeeting(meeting, { t: "sfu", op: "untracks", userId: me.userId, kinds: closing.map((track) => track.kind) }, me.userId);
    await this.sfuApi.closeTracks(
      me.media.sessionId,
      closing.map((track) => track.mid),
    );
  }

  private async sfuSubscribe(socket: WebSocket, meeting: string, message: Record<string, unknown>, gen: number | undefined): Promise<void> {
    const wanted = Array.isArray(message.tracks)
      ? (message.tracks as { userId?: unknown; kind?: unknown; quality?: unknown }[]).slice(0, SUBSCRIBE_BATCH)
      : [];
    const me = this.attachmentOf(socket);
    const ref = refOf(message);
    const sessions = this.meetingSessions(meeting);
    const found: { userId: string; kind: MediaKind; quality?: VideoQuality; track: SfuTrack & { sessionId: string } }[] = [];
    // Once each: what they already receive, or ask for twice in one go, isn't opened again.
    const taken = new Set((sessionOf(me, gen)?.subs ?? []).map((sub) => `${sub.userId}:${sub.kind}`));
    for (const want of wanted) {
      if (typeof want.userId !== "string" || want.userId === me.userId) continue;
      const kind = want.kind as MediaKind;
      const publisher = sessions.get(want.userId);
      if (!publisher?.tracks.some((track) => track.kind === kind) || taken.has(`${want.userId}:${kind}`)) continue;
      taken.add(`${want.userId}:${kind}`);
      found.push({
        userId: want.userId,
        kind,
        ...(kind === "mic" ? {} : { quality: qualityOf(want.quality) }),
        track: {
          location: "remote",
          sessionId: publisher.sessionId,
          trackName: kind,
          ...(kind === "mic" ? {} : { simulcast: simulcast(kind, want.quality) }),
        },
      });
    }
    // Past the meeting hours, voice only until the period resets (docs/pricing.md).
    if (this.clock()?.usage(Date.now()).paused) {
      const voices = found.filter((item) => item.kind === "mic");
      if (!voices.length) return sendSfu(socket, { op: "error", code: found.length ? "video_paused" : "no_tracks", ...ref, ...recvTag(gen) });
      found.length = 0;
      found.push(...voices);
    }
    // Video is what costs: past the cap, the extra cameras and screens are left out.
    let room = MAX_VIDEO_SUBSCRIPTIONS - receivingSessions(me).flatMap(({ session }) => session.subs ?? []).filter((sub) => sub.kind !== "mic").length;
    const allowed = found.filter((item) => item.kind === "mic" || room-- > 0);
    if (!allowed.length) return sendSfu(socket, { op: "error", code: found.length ? "too_much_video" : "no_tracks", ...ref, ...recvTag(gen) });
    found.length = 0;
    found.push(...allowed);

    const sessionId = await this.sessionFor(socket, gen);
    const result = await this.sfuApi.newTracks(
      sessionId,
      found.map((item) => item.track),
    );
    // Some tracks can fail (not live yet) while the rest go through: those are
    // offered, the others named to ask for again. Failing the lot left the
    // SFU's offer unanswered, and the session refused everything after it.
    const placed = found.map((item, index) => ({ ...item, mid: result.tracks?.[index]?.mid ?? "", code: result.tracks?.[index]?.errorCode }));
    const subscriber = this.attachmentOf(socket);
    // Out of that meeting (or that connection) while the SFU answered: nothing is kept or offered.
    const receiving = sessionOf(subscriber, gen);
    if (subscriber.meeting !== meeting || subscriber.leaving || receiving?.sessionId !== sessionId) {
      const opened = placed.filter((item) => !item.code && item.mid).map((item) => item.mid);
      if (opened.length) await this.sfuApi.closeTracks(sessionId, opened).catch(() => undefined);
      return;
    }
    // Their sender left or reconnected meanwhile: that track is dead, and asked for again if they're back.
    const now = this.meetingSessions(meeting);
    const gone = placed.filter((item) => !item.code && item.mid && now.get(item.userId)?.sessionId !== item.track.sessionId);
    for (const item of gone) item.code = "publisher_gone";
    const given = placed.filter((item) => !item.code && item.mid);
    const failed = placed.filter((item) => item.code).map((item) => ({ userId: item.userId, kind: item.kind, code: item.code! }));
    const sdp = result.requiresImmediateRenegotiation ? (result.sessionDescription?.sdp ?? "") : "";
    if (!given.length && !sdp) return sendSfu(socket, { op: "error", code: failed[0]?.code ?? "sfu_error", ...ref, ...recvTag(gen) });
    receiving.subs = [...(receiving.subs ?? []), ...given.map(({ mid, userId, kind, quality }) => ({ mid, userId, kind, ...(quality ? { quality } : {}) }))];
    this.remember(socket, subscriber);
    if (sdp) this.offered(socket, gen);
    sendSfu(socket, {
      op: "offer",
      sdp,
      ...ref,
      ...recvTag(gen),
      tracks: given.map(({ userId, kind, mid }) => ({ userId, kind, mid })),
      ...(failed.length ? { failed } : {}),
    });
    // Closed after the offer, so they go in the answer's queue turn, not ahead of it.
    if (gone.length) void this.queueSfu(socket, () => this.sfuApi.closeTracks(sessionId, gone.map((item) => item.mid))).catch(() => undefined);
    // The hours ran out while the SFU answered.
    if (this.clock()?.usage(Date.now()).paused) this.pauseVideo();
  }

  private async sfuQuality(socket: WebSocket, meeting: string, message: Record<string, unknown>, gen: number | undefined): Promise<void> {
    const me = this.attachmentOf(socket);
    const viewer = sessionOf(me, gen);
    const publisher = typeof message.userId === "string" ? this.publisher(meeting, message.userId) : null;
    const kind = message.kind as VideoKind;
    const valid =
      viewer &&
      publisher?.media &&
      typeof message.mid === "string" &&
      (kind === "camera" || kind === "screen") &&
      VIDEO_QUALITIES.includes(message.quality as never);
    if (!valid) return sendSfu(socket, { op: "error", code: "bad_request", ...refOf(message), ...recvTag(gen) });
    await this.askForLayer(socket, viewer, gen, publisher!.media!, kind, message.mid as string, message.quality);
    // Kept only once the SFU took it: a refused change mustn't switch off the layer still being sent (syncLayers).
    const fresh = this.attachmentOf(socket);
    const sub = sessionOf(fresh, gen)?.subs?.find((one) => one.mid === message.mid);
    if (sub) {
      sub.quality = message.quality as VideoQuality;
      this.remember(socket, fresh);
    }
  }

  /** Tells the SFU which of a camera's or screen's layers to forward to this viewer. */
  private async askForLayer(socket: WebSocket, viewer: SfuSession, gen: number | undefined, publisher: SfuMedia, kind: VideoKind, mid: string, quality: unknown): Promise<void> {
    const result = await this.sfuApi.updateTracks(viewer.sessionId, [
      {
        location: "remote",
        sessionId: publisher.sessionId,
        trackName: kind,
        mid,
        simulcast: simulcast(kind, quality),
      },
    ]);
    // Out of the meeting, or onto a new connection, while the SFU answered: its offer is for a session no longer theirs.
    const current = this.attachmentOf(socket);
    if (current.leaving || sessionOf(current, gen)?.sessionId !== viewer.sessionId) return;
    if (result.requiresImmediateRenegotiation && result.sessionDescription) {
      this.offered(socket, gen);
      sendSfu(socket, { op: "offer", sdp: result.sessionDescription.sdp, tracks: [], renegotiate: true, ...recvTag(gen) });
    }
  }

  /**
   * Until someone answers the offer just sent, their next SFU request waits:
   * the SFU refuses anything on a session whose offer is still out ("expecting
   * a remote answer"), and the browser then has to make a new connection. In a
   * meeting of ten or more, people joining broke someone's session every few
   * seconds. An answer that doesn't come lets the queue go on after
   * ANSWER_WAIT_MS; one that came holds it until the SFU has taken it.
   */
  private offered(socket: WebSocket, gen: number | undefined): void {
    this.unanswered.get(socket)?.open();
    let release!: () => void;
    const answered = new Promise<void>((resolve) => (release = resolve));
    const timer = setTimeout(() => gate.open(), ANSWER_WAIT_MS);
    let held = false;
    const gate: OfferGate = {
      gen,
      answered,
      hold: () => {
        held = true;
        clearTimeout(timer);
      },
      // An answer already on its way to the SFU opens it once taken.
      giveUp: () => held || gate.open(),
      open: () => {
        clearTimeout(timer);
        if (this.unanswered.get(socket) === gate) this.unanswered.delete(socket);
        release();
      },
    };
    this.unanswered.set(socket, gate);
  }

  /**
   * The person's SFU session, created on first use and kept while they stay at
   * the table: the receiving one numbered `gen`, or the one that sends (and
   * receives too, for a client without one apart).
   */
  private async sessionFor(socket: WebSocket, gen?: number): Promise<string> {
    const existing = sessionOf(this.attachmentOf(socket), gen);
    if (existing) return existing.sessionId;
    const sessionId = await this.sfuApi.newSession();
    const me = this.attachmentOf(socket);
    const made = sessionOf(me, gen);
    if (made) return made.sessionId; // Another message made one meanwhile.
    // Gone, or that connection replaced, while it was made: not kept (the caller sees it isn't theirs).
    if (me.leaving || (gen !== undefined && gen < (this.recvGens.get(socket)?.gen ?? 0))) return sessionId;
    if (gen === undefined) me.media = { sessionId, tracks: [] };
    else me.recv = { sessionId, gen };
    this.remember(socket, me);
    return sessionId;
  }

  private meetingSessions(meeting: string): Map<string, SfuMedia> {
    const sessions = new Map<string, SfuMedia>();
    for (const socket of this.meetingMembers(meeting)) {
      const them = this.attachmentOf(socket);
      if (them.media) sessions.set(them.userId, them.media);
    }
    return sessions;
  }

  private publisher(meeting: string, userId: string): Attachment | null {
    for (const socket of this.meetingMembers(meeting)) {
      const attachment = this.attachmentOf(socket);
      if (attachment.userId === userId) return attachment;
    }
    return null;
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
    // No answer is coming: what waits for one goes on.
    this.unanswered.get(socket)?.giveUp();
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
    const meetings = new Set<string>();
    for (const socket of this.present()) {
      const meeting = this.attachmentOf(socket).meeting;
      if (this.closeSubs(socket, (sub) => sub.kind !== "mic") && meeting) meetings.add(meeting);
    }
    meetings.forEach((meeting) => this.syncLayers(meeting));
  }

  private closeSubs(socket: WebSocket, match: (sub: SfuSub) => boolean): boolean {
    const me = this.attachmentOf(socket);
    let closed = false;
    for (const { session, gen } of receivingSessions(me)) {
      const gone = session.subs?.filter(match) ?? [];
      if (!gone.length) continue;
      session.subs = session.subs!.filter((sub) => !match(sub));
      this.closeLater(socket, session.sessionId, gone.map((sub) => sub.mid), gen);
      closed = true;
    }
    if (closed) this.remember(socket, me);
    return closed;
  }

  /**
   * Closes tracks on someone's session in their queue's turn: not while an
   * offer to them is unanswered. Not on a receiving session replaced
   * meanwhile (`gen`): the client closed it, and a broken one only holds the queue up.
   */
  private closeLater(socket: WebSocket, sessionId: string, mids: string[], gen?: number): void {
    void this.queueSfu(socket, async () => {
      if (gen !== undefined && gen < (this.recvGens.get(socket)?.gen ?? 0)) return;
      await this.sfuApi.closeTracks(sessionId, mids);
    }).catch(() => undefined);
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
      for (const sub of receivingSessions(this.attachmentOf(socket)).flatMap(({ session }) => session.subs ?? [])) {
        if (sub.kind !== "camera") continue;
        const rids = watched.get(sub.userId) ?? new Set<string>();
        rids.add(RANKED[sub.quality ?? "low"]);
        watched.set(sub.userId, rids);
      }
    }
    const now = Date.now();
    for (const socket of members) {
      const me = this.attachmentOf(socket);
      if (!me.media?.tracks.some((track) => track.kind === "camera")) continue;
      const spoke = this.spokeAt.get(me.userId);
      if (spoke !== undefined && !me.speaking && now - spoke >= RECENT_SPEAKER_MS) this.spokeAt.delete(me.userId);
      const talking = me.speaking || (spoke !== undefined && now - spoke < RECENT_SPEAKER_MS);
      const rids = [...new Set([...(watched.get(me.userId) ?? []), ...(talking ? speakerLayers : [RANKED.low])])].sort();
      const before = me.media.layers;
      if (before === rids.join("")) continue;
      me.media.layers = rids.join("");
      this.remember(socket, me);
      sendSfu(socket, { op: "layers", kind: "camera", rids });
      // Before the first word, the camera sends every layer it publishes: nothing comes back on.
      const back = before === undefined ? [] : rids.filter((rid) => !before.includes(rid));
      if (back.length) this.askAgainLater(meeting, me.userId, back);
    }
  }

  /**
   * A layer turned back on reaches the SFU's viewers only some 8 s later.
   * Until then, a viewer who asked for it gets the next one the SFU has (the
   * 720p layer for a phone asking 360p, the 180p one for the big card), and
   * the SFU stays on that one after the asked-for layer arrives. So once it
   * has had time to, those viewers ask for it again, and once more a little
   * later in case the layer was slower or the request failed (one timer a
   * camera, started again by each layer turned back on).
   */
  private askAgainLater(meeting: string, userId: string, rids: Iterable<string>, round = 1): void {
    const key = `${userId}:camera`;
    const pending = this.layersUp.get(key);
    if (pending) clearTimeout(pending.timer);
    const back = new Set([...(pending?.rids ?? []), ...rids]);
    this.layersUp.set(key, {
      rids: back,
      timer: setTimeout(
        () => {
          this.layersUp.delete(key);
          this.askAgain(meeting, userId, back);
          if (round < LAYER_BACK_ROUNDS) this.askAgainLater(meeting, userId, back, round + 1);
        },
        round === 1 ? LAYER_BACK_MS : LAYER_BACK_AGAIN_MS,
      ),
    });
  }

  private askAgain(meeting: string, userId: string, rids: Set<string>): void {
    const sending = this.publisher(meeting, userId)?.media?.layers ?? "";
    for (const socket of this.meetingMembers(meeting)) {
      for (const { session, gen } of receivingSessions(this.attachmentOf(socket))) {
        for (const sub of session.subs ?? []) {
          const rid = RANKED[sub.quality ?? "low"];
          if (sub.userId !== userId || sub.kind !== "camera" || !rids.has(rid) || !sending.includes(rid)) continue;
          // Checked again when its turn comes.
          void this.queueSfu(socket, async () => {
            const now = this.attachmentOf(socket);
            const viewer = now.meeting === meeting ? sessionOf(now, gen) : null;
            const still = viewer?.subs?.find((one) => one.mid === sub.mid && one.userId === userId && one.kind === "camera");
            const publisher = this.publisher(meeting, userId);
            if (!viewer || !still || !publisher?.media || RANKED[still.quality ?? "low"] !== rid) return;
            await this.askForLayer(socket, viewer, gen, publisher.media, "camera", still.mid, still.quality);
          }).catch(() => undefined);
        }
      }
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

  /** The room's one alarm, for whatever comes first: the meeting clock's next turn, or a demo office change going back. */
  private rearm(now: number): void {
    const room = this.roomName();
    const oldest = room && lobbyCopyNumber(room) !== null ? this.pieces.oldest() : null;
    const wakes = [this.clock()?.nextWake(now) ?? null, oldest === null ? null : oldest + LOBBY_PIECE_MS].filter((at): at is number => at !== null);
    if (wakes.length) this.ctx.waitUntil(this.ctx.storage.setAlarm(Math.max(Math.min(...wakes), now + 1000)));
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
    const present = this.present().length;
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
    this.usage.called(now - me.callSince, me.videoSince ? now - me.videoSince : 0, now);
    me.callSince = null;
    me.videoSince = null;
  }

  /** Counts this person's time in the room, once, as their socket ends. */
  private endStay(attachment: Attachment): void {
    const now = Date.now();
    this.closeCallTime(attachment, now);
    // Everyone else still here, plus the one leaving: how full the room was.
    const others = this.present().filter((socket) => this.attachmentOf(socket).userId !== attachment.userId);
    this.usage.stayed(now - attachment.joinedAt, 0, others.length + 1, now);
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
    seat: attachment.seat,
    note: liveNote(attachment.note),
    ...(attachment.listening ? { listening: true } : {}),
    ...(liveBusy(attachment.calendar) ? { calendar: attachment.calendar } : {}),
  };
}

function sendSfu(socket: WebSocket, message: SfuServerMessage): void {
  send(socket, { t: "sfu", ...message });
}

type SfuSub = { mid: string; userId: string; kind: MediaKind; quality?: VideoQuality };
interface SfuSession {
  sessionId: string;
  subs?: SfuSub[];
}

/** The receiving connection a message is for, by the client's number for it; none for a client with one connection. */
function recvGenOf(message: Record<string, unknown>): number | undefined {
  const gen = message.recv;
  return typeof gen === "number" && Number.isSafeInteger(gen) && gen > 0 ? gen : undefined;
}

function recvTag(gen: number | undefined): { recv?: number } {
  return gen === undefined ? {} : { recv: gen };
}

/** The session receiving connection `gen` stands for, or the one that sends, with none. */
function sessionOf(me: Attachment, gen: number | undefined): SfuSession | null | undefined {
  return gen === undefined ? me.media : me.recv?.gen === gen ? me.recv : null;
}

/** The sessions someone receives on: the one that sends, for a client without one apart, or that one. */
function receivingSessions(me: Attachment): { session: SfuSession; gen?: number }[] {
  return [...(me.media ? [{ session: me.media as SfuSession }] : []), ...(me.recv ? [{ session: me.recv as SfuSession, gen: me.recv.gen }] : [])];
}

/** What can be asked of the SFU before joining a meeting: setting up the connection ahead (sfuPublish). */
const READY_OPS = new Set(["publish", "answer", "drop"]);
const FREEING_OPS = new Set(["answer", "drop", "unpublish", "unsubscribe"]);
/** Someone's SFU requests still waiting their turn, at most: past it, the rest are refused until the SFU catches up. */
const SFU_BACKLOG = 32;
/** Requests that change what is sent or watched, after which the meeting's camera layers are worked out again. */
const LAYER_OPS = new Set(["publish", "drop", "unpublish", "subscribe", "unsubscribe", "quality"]);
/** Layers named a, b, c: the SFU steps down through them in that order, where h, m, l went from 720p straight to 180p. */
const RANKED = LAYER_RID;
/** One person's SFU session in a meeting (Attachment.media). */
type SfuMedia = NonNullable<Attachment["media"]>;
/** How long after talking someone's camera keeps every layer (syncLayers). */
const RECENT_SPEAKER_MS = 60_000;
/** Up to this many people, the meeting stage is a grid with no big card (GRID_MOST.stage in meetingStage.ts, plus you). */
const GRID_PEOPLE = 9;
/** How long after a layer is turned back on its viewers ask for it again (askAgainLater): the SFU forwards it some 8 s later. */
const LAYER_BACK_MS = 10_000;
/** ...and how long after that they ask once more, in case it was slower or the first request failed. */
const LAYER_BACK_AGAIN_MS = 15_000;
const LAYER_BACK_ROUNDS = 2;
/** How long someone's next SFU request waits for their answer to an offer (offered) before going ahead anyway. */
const ANSWER_WAIT_MS = 4_000;
/** A meeting's board noted in its chat once in this long, however often it's left and opened again. */
const BOARD_NOTE_AGAIN_MS = 2 * 60 * 1000;

/**
 * A camera whose layer is missing falls back to another. A screen doesn't:
 * a still screen sends next to nothing, so the SFU's estimate stays low and it
 * would keep forwarding the thumbnail to a viewer who has the screen full size.
 */
function simulcast(kind: MediaKind, quality: unknown): NonNullable<SfuTrack["simulcast"]> {
  return {
    preferredRid: RANKED[qualityOf(quality)],
    // The layer asked for, whatever the SFU estimates: its step-down held people who also send a camera at 360p
    // on links with room to spare. Viewers step a camera down themselves when it strains (videoStrain.ts).
    priorityOrdering: "none",
    ridNotAvailable: kind === "screen" ? "none" : "asciibetical",
  };
}

/** The request's `ref`, to send back with its reply. */
function refOf(message: Record<string, unknown>): { ref?: number } {
  return typeof message.ref === "number" ? { ref: message.ref } : {};
}

/** An offer out to someone: `answered` once they answer it or it's given up; `hold` while their answer is being taken. */
interface OfferGate {
  /** The receiving connection it went to. */
  gen: number | undefined;
  answered: Promise<void>;
  hold: () => void;
  giveUp: () => void;
  open: () => void;
}

function qualityOf(quality: unknown): VideoQuality {
  return VIDEO_QUALITIES.includes(quality as VideoQuality) ? (quality as VideoQuality) : "low";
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
