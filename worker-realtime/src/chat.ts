import { DurableObject } from "cloudflare:workers";
import { plainMessage } from "shared-protocol/chatFormat";
import {
  CHANNEL_HISTORY_MAX,
  CHAT_BODY_MAX,
  CHAT_PAGE,
  CloseCode,
  FILE_MAX,
  FILES_PER_MESSAGE,
  GENERAL_CHANNEL,
  JUMP_MAX,
  MEETING_PEOPLE_MAX,
  MENTIONS_MAX,
  SEARCH_MAX,
  HEARTBEAT_PING,
  LOBBY_CHANNELS,
  LOBBY_CHAT,
  LOBBY_RETENTION_DAYS,
  HEARTBEAT_PONG,
  MODERATOR,
  REPLY_SNIPPET,
  SUPPORT_CHANNEL,
  VOICE_MAX_SECONDS,
  VOICE_PEAKS,
  cleanChannelName,
  dmChannelId,
  dmMembers,
  isDm,
  isVoice,
  type ChannelSummary,
  type ChatClientMessage,
  type ChatFile,
  type ChatMeeting,
  AGENT_BEFORE_MAX,
  AGENT_BEFORE_MS,
  type AgentCard,
  type AgentMail,
  type ChatMessage,
  type ChatReply,
  type ChatServerMessage,
  type LobbyChatPage,
  type HelpNews,
  type RoomTicket,
  issuedBefore,
  REVOKED_FOR_MS,
} from "shared-protocol";

/** Where a membership taken away lately is remembered, by person (issuedBefore). */
const revokedKey = (userId: string) => `revoked:${userId}`;
import { readTicket, TICKET_HEADER } from "./headers";
import { pushTo } from "./push";
import { markActive } from "./usage";

/** What the socket remembers about whoever is on it. */
interface Attachment {
  userId: string;
  name: string;
  /** The session the socket's tab is signed in with: a push skips the devices that have the app open. */
  session?: string;
  /** Sends in this window, to keep a runaway client from filling the office. */
  sends: number;
  window: number;
  /** Every message in this window, kept in memory only: a flood is over long before the object sleeps. */
  messages?: number;
  /** When they last said they were typing, so a chatty browser is heard every few seconds at most. */
  typedAt?: number;
  /** How many days back they can read and search (their office's plan); none is all of it. */
  history?: number;
}

interface ChannelRow extends Record<string, SqlStorageValue> {
  id: string;
  kind: string;
  name: string;
  created_at: number;
}

interface MessageRow extends Record<string, SqlStorageValue> {
  seq: number;
  channel: string;
  author: string;
  author_name: string;
  body: string;
  files: string | null;
  mentions: string | null;
  at: number;
  edited_at: SqlStorageValue;
  reply_to: SqlStorageValue;
  meeting: SqlStorageValue;
  nonce: SqlStorageValue;
  talk: SqlStorageValue;
  card: SqlStorageValue;
}

const COLUMNS = "seq, channel, author, author_name, body, files, mentions, at, edited_at, reply_to, meeting, nonce, talk, card";
/** Writing that runs words together without spaces, which the search index can't split into words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
/** A message's id from its sender's app (ChatMessage.nonce): a short random string. */
const NONCE = /^[A-Za-z0-9_-]{8,64}$/;
/** How much of each message said before one an agent gets is shown to it. */
const AGENT_BEFORE_BODY = 400;
/** Lobby direct messages passed along lately, by sender and id, so one sent again isn't passed twice. */
const PASSED_KEPT = 200;

/** Writes (messages, edits, deletions, reactions, new conversations): a runaway client is stopped at ten a second; a person never gets near it. */
const SENDS_PER_TEN_SECONDS = 100;
/** The lobby is open to anyone, so a script gets far less: a person writes a few lines in ten seconds. */
const LOBBY_SENDS_PER_TEN_SECONDS = 15;
/** Everything a socket says, reads and searches included: past this it's closed, as the floor closes one. */
const MESSAGES_PER_TEN_SECONDS = 300;
/** What changes the chat for everyone, counted against the sends. */
const WRITES = new Set(["chat_send", "chat_edit", "chat_delete", "chat_react", "chat_channel", "chat_dm", "chat_talk"]);
/** Messages between trims. Cheap, and it keeps the object's storage bounded. */
const TRIM_EVERY = 500;
const TEN_SECONDS = 10_000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Where "is this the lobby's chat" is kept, so an alarm knows without a request. */
const LOBBY_FLAG = "lobby";
/** The office this chat belongs to, which its files are kept under. */
const OFFICE_KEY = "office";

/**
 * One of these per office. It holds that office's channels and messages in its
 * own SQLite, and fans new ones out over sockets that are already open.
 *
 * The sockets hibernate, so an office with ten people connected all day costs
 * nothing while nobody is typing: the object wakes for the millisecond it takes
 * to write a message and pass it on.
 *
 * The public lobby has one of these too, named "lobby", shared by every copy
 * of its floor. There the channels are fixed, guests may post under the name
 * they walked in with, there are no new channels or files, TinyFloor's admin
 * can change or take down any message, and an alarm once a day forgets anything older than
 * a week. Its direct messages are passed from one socket to the other and
 * never written down, so they last as long as both people stay.
 */
export class Chat extends DurableObject<Env> {
  private lobby = false;
  private office: string | null = null;
  /** When the office was last marked as used for something said here: once an hour is plenty (admin's "last active"). */
  private activeAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking the object: a ping from everyone every few seconds
    // kept it awake, and billed, the whole time anyone had the office open.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_PING, HEARTBEAT_PONG));
    ctx.blockConcurrencyWhile(async () => {
      this.lobby = (await ctx.storage.get<boolean>(LOBBY_FLAG)) === true;
      this.office = (await ctx.storage.get<string>(OFFICE_KEY)) ?? null;
      this.sql.exec(`CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        channel TEXT NOT NULL,
        author TEXT NOT NULL,
        author_name TEXT NOT NULL,
        body TEXT NOT NULL,
        image TEXT,
        at INTEGER NOT NULL
      )`);
      this.sql.exec("CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel, seq)");
      // Added with editing; older objects get the column the first time they wake.
      const columns = this.sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('messages')").toArray();
      if (!columns.some((column) => column.name === "edited_at")) this.sql.exec("ALTER TABLE messages ADD COLUMN edited_at INTEGER");
      // And with files and mentions, both JSON. (`image` is from before files, and was never used.)
      if (!columns.some((column) => column.name === "files")) this.sql.exec("ALTER TABLE messages ADD COLUMN files TEXT");
      if (!columns.some((column) => column.name === "mentions")) this.sql.exec("ALTER TABLE messages ADD COLUMN mentions TEXT");
      // And replies: the message answered, by seq, read again whenever the reply is sent out.
      if (!columns.some((column) => column.name === "reply_to")) this.sql.exec("ALTER TABLE messages ADD COLUMN reply_to INTEGER");
      // And the main meeting's card in #general, as JSON (ChatMeeting).
      if (!columns.some((column) => column.name === "meeting")) this.sql.exec("ALTER TABLE messages ADD COLUMN meeting TEXT");
      // And the sender's own id for it, so one sent twice (a dropped connection) is posted once.
      if (!columns.some((column) => column.name === "nonce")) this.sql.exec("ALTER TABLE messages ADD COLUMN nonce TEXT");
      // And asking to talk, as a card in direct messages (ChatMessage.talk).
      if (!columns.some((column) => column.name === "talk")) this.sql.exec("ALTER TABLE messages ADD COLUMN talk INTEGER");
      // And an agent's card under its words, as JSON (AgentCard).
      if (!columns.some((column) => column.name === "card")) this.sql.exec("ALTER TABLE messages ADD COLUMN card TEXT");
      this.sql.exec("CREATE INDEX IF NOT EXISTS messages_nonce ON messages (author, nonce) WHERE nonce IS NOT NULL");
      this.searchable();
      this.sql.exec(`CREATE TABLE IF NOT EXISTS reads (
        member TEXT NOT NULL,
        channel TEXT NOT NULL,
        seq INTEGER NOT NULL,
        PRIMARY KEY (member, channel)
      )`);
      // The office's agents, as chat has met them (agentInbox, agentPost): a conversation with one says what it has seen.
      this.sql.exec("CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY)");
      this.sql.exec(`CREATE TABLE IF NOT EXISTS reactions (
        seq INTEGER NOT NULL,
        member TEXT NOT NULL,
        emoji TEXT NOT NULL,
        PRIMARY KEY (seq, member, emoji)
      )`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        seen_at INTEGER NOT NULL
      )`);
    });
  }

  private get sql(): SqlStorage {
    return this.ctx.storage.sql;
  }

  /**
   * Every message's words and file names in a full-text index (SQLite's FTS5,
   * the way Signal Desktop searches its messages), kept by triggers through
   * every insert, edit, delete and trim. Searching used to read the newest
   * 20,000 messages and look through them here, so anything older was never
   * found. Case and accents are folded, as before. Made, and filled from what
   * is already here, the first time an object wakes without it.
   */
  private searchable(): void {
    const made = this.sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name = 'messages_fts'").one().n > 0;
    if (made) return;
    const words = (row: "new" | "messages") =>
      `${row}.body || ' ' || COALESCE((SELECT group_concat(json_extract(value, '$.name'), ' ') FROM json_each(${row}.files)), '')`;
    this.sql.exec("CREATE VIRTUAL TABLE messages_fts USING fts5(words, tokenize = 'unicode61 remove_diacritics 2')");
    this.sql.exec(`CREATE TRIGGER messages_fts_insert AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts (rowid, words) VALUES (new.seq, ${words("new")});
    END`);
    this.sql.exec(`CREATE TRIGGER messages_fts_update AFTER UPDATE OF body, files ON messages BEGIN
      DELETE FROM messages_fts WHERE rowid = old.seq;
      INSERT INTO messages_fts (rowid, words) VALUES (new.seq, ${words("new")});
    END`);
    this.sql.exec(`CREATE TRIGGER messages_fts_delete AFTER DELETE ON messages BEGIN
      DELETE FROM messages_fts WHERE rowid = old.seq;
    END`);
    this.sql.exec(`INSERT INTO messages_fts (rowid, words) SELECT seq, ${words("messages")} FROM messages`);
  }

  private readonly attachments = new WeakMap<WebSocket, Attachment>();

  async fetch(request: Request): Promise<Response> {
    const ticket = readTicket(request.headers.get(TICKET_HEADER));
    if (!ticket) return new Response("Unauthorized", { status: 401 });
    // Taken out of the office after this ticket was issued: it doesn't let them back in.
    const revoked = await this.ctx.storage.get<number>(revokedKey(ticket.sub));
    if (revoked !== undefined && Date.now() - revoked > REVOKED_FOR_MS) await this.ctx.storage.delete(revokedKey(ticket.sub));
    else if (issuedBefore(ticket, revoked)) return new Response("Forbidden", { status: 403 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    if (ticket.room === `chat:${LOBBY_CHAT}` && !this.lobby) {
      this.lobby = true;
      await this.ctx.storage.put(LOBBY_FLAG, true);
    }
    if (!this.lobby && !this.office && ticket.room.startsWith("chat:")) {
      this.office = ticket.room.slice("chat:".length);
      await this.ctx.storage.put(OFFICE_KEY, this.office);
    }
    const attachment: Attachment = { userId: ticket.sub, name: ticket.name, ...(ticket.sid ? { session: ticket.sid } : {}), ...(ticket.history ? { history: ticket.history } : {}), sends: 0, window: 0 };
    this.remember(server, attachment);

    this.sql.exec(
      `INSERT INTO people (id, name, seen_at) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at`,
      ticket.sub,
      ticket.name,
      Date.now(),
    );

    // One person can have several tabs open; each gets its own socket.
    this.send(server, { t: "chat_ready", me: ticket.sub, channels: this.channelsFor(ticket.sub, this.since(attachment)) });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string") return;
    // The runtime answers pings (setWebSocketAutoResponse); this is only a fallback.
    if (raw === HEARTBEAT_PING) return socket.send(HEARTBEAT_PONG);

    const me = this.attachmentOf(socket);
    if (!me) return;

    const now = Date.now();
    if (now - me.window > TEN_SECONDS) {
      me.window = now;
      me.sends = 0;
      me.messages = 0;
    }
    me.messages = (me.messages ?? 0) + 1;
    if (me.messages > MESSAGES_PER_TEN_SECONDS) return socket.close(CloseCode.TooManyMessages, "too_many_messages");

    let message: ChatClientMessage;
    try {
      message = JSON.parse(raw) as ChatClientMessage;
    } catch {
      return;
    }

    if (WRITES.has(message.t)) {
      me.sends++;
      this.remember(socket, me);
      if (me.sends > (this.lobby ? LOBBY_SENDS_PER_TEN_SECONDS : SENDS_PER_TEN_SECONDS)) {
        // A message says why it didn't go; the rest are dropped.
        if (message.t === "chat_send") this.send(socket, { t: "chat_error", code: "slow_down", ...nonceOf(message.nonce) });
        return;
      }
    }

    switch (message.t) {
      case "chat_send":
        return this.post(socket, me, message.channel, message.body, message.files, message.mentions, message.replyTo, now, message.nonce, message.quote);
      case "chat_history":
        return this.page(socket, me, message.channel, message.before, message.to);
      case "chat_search":
        return this.search(socket, me, message.q);
      case "chat_typing":
        return this.typing(socket, me, message.channel, message.on !== false, now);
      case "chat_read":
        return this.markRead(me.userId, message.channel, message.seq);
      case "chat_react":
        return this.react(me, message.seq, message.emoji, message.on, message.channel);
      case "chat_channel":
        return this.makeChannel(socket, me, message.name, now);
      case "chat_dm":
        return this.openDm(socket, me, message.userId, now);
      case "chat_talk":
        return this.askedToTalk(me, message.userId, now);
      case "chat_edit":
        return this.edit(me, message.seq, message.body, message.channel, message.mentions, now);
      case "chat_delete":
        return this.remove(me, message.seq, message.channel);
    }
  }

  webSocketClose(socket: WebSocket): void {
    const who = this.attachmentOf(socket);
    this.attachments.delete(socket);
    // The last tab of someone in the lobby closed: whatever they said privately there goes with them.
    if (!this.lobby || !who) return;
    const still = this.ctx.getWebSockets().some((other) => other !== socket && this.attachmentOf(other)?.userId === who.userId);
    if (still) return;
    this.broadcast({ t: "chat_gone", userId: who.userId });
    // And the room's own short memory of it (kept for resends) goes too.
    for (const [key, message] of this.passed) if (dmMembers(message.channel)?.includes(who.userId)) this.passed.delete(key);
  }

  /**
   * The conversation with the TinyFloor team changed: everyone here (or only
   * `userId`, in the lobby) reads it again from the API. With `news`, the
   * team wrote: the tabs that are open say so themselves, and everyone it's
   * for hears on their other devices as a push. `officeId` names the office,
   * which this chat only learns once someone there has opened it.
   */
  async helpChanged(userId?: string, news?: HelpNews, officeId?: string): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) {
      const who = this.attachmentOf(socket);
      if (who && (!userId || who.userId === userId)) this.send(socket, { t: "help_changed", ...(news ? { news } : {}) });
    }
    const office = this.office ?? officeId;
    if (!news || (!userId && !office)) return;
    const url = userId ? `/lobby/chat/${SUPPORT_CHANNEL}` : `/office/${office}/chat/${SUPPORT_CHANNEL}`;
    await pushTo(this.env, userId ? [userId] : { office: office! }, { ...news, tag: "help", url }, { except: this.openSessions() });
  }

  /**
   * Someone is waiting for a seat, or the list changed: every open tab here
   * hears it (the admins' read People again and, for someone new, say so on
   * the floor). Someone new is news for the admins, so it's also a push to
   * their devices where the office isn't open.
   */
  async seatWaitChanged(officeId: string, joined?: { id: string; name: string }): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) {
      if (this.attachmentOf(socket)) this.send(socket, { t: "seat_wait", ...(joined ? { joined } : {}) });
    }
    if (!joined) return;
    const { results } = await this.env.DB.prepare(
      "SELECT m.user_id, o.name FROM memberships m JOIN offices o ON o.id = m.office_id WHERE m.office_id = ? AND m.role = 'admin'",
    )
      .bind(officeId)
      .all<{ user_id: string; name: string }>();
    if (!results.length) return;
    const payload = {
      title: `${joined.name || "Someone"} is waiting for a seat`,
      body: `${results[0].name} is full. Add seats to let them in.`,
      tag: `seat-wait:${joined.id}`,
      url: `/office/${officeId}/people`,
      sticky: true,
    };
    await pushTo(this.env, results.map((row) => row.user_id), payload, { office: officeId, except: this.openSessions() }).catch((error: unknown) =>
      console.error("chat: push failed", error),
    );
  }

  /** The sessions with a tab open here: they're told in the app, not by a push. */
  private openSessions(): string[] {
    return [...new Set(this.ctx.getWebSockets().flatMap((socket) => this.attachmentOf(socket)?.session ?? []))];
  }

  /** Someone's membership ended: their sockets close and their DMs stay put. */
  async removeMember(userId: string): Promise<void> {
    // A ticket they got just before still has up to a minute to run: it mustn't let them back in (fetch).
    await this.ctx.storage.put(revokedKey(userId), Date.now());
    for (const socket of this.ctx.getWebSockets()) {
      if (this.attachmentOf(socket)?.userId !== userId) continue;
      try {
        socket.close(CloseCode.AccessRevoked, "access_revoked");
      } catch {
        // Already gone.
      }
      this.attachments.delete(socket);
    }
  }

  /**
   * An agent writing (agent.ts), the way a person's tab would: into a channel
   * the office has, or a direct message with one of the team. It has no tab
   * of its own, so nothing is sent back to one; whether it went is the answer.
   */
  async agentPost(
    officeId: string,
    agent: { id: string; name: string },
    channel: string,
    body: string,
    mentions: string[],
    card?: AgentCard,
  ): Promise<{ ok: true; seq: number } | { ok: false; code: "no_such_channel" | "empty" }> {
    if (this.lobby) return { ok: false, code: "no_such_channel" };
    if (!this.office) {
      this.office = officeId;
      await this.ctx.storage.put(OFFICE_KEY, officeId);
    }
    this.sql.exec("INSERT OR IGNORE INTO agents (id) VALUES (?)", agent.id);
    const text = body.trim();
    if (!text) return { ok: false, code: "empty" };
    // A channel someone made, or #general; an agent doesn't start new ones by writing to a name.
    const known =
      isDm(channel) || channel === GENERAL_CHANNEL || this.sql.exec("SELECT 1 FROM channels WHERE id = ?", channel).toArray().length > 0;
    if (!known || !this.mayPost(agent.id, channel)) return { ok: false, code: "no_such_channel" };
    const before = Number(this.sql.exec<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM messages").one().seq ?? 0);
    const tab = { send() {} } as unknown as WebSocket;
    const me: Attachment = { userId: agent.id, name: agent.name, sends: 0, window: 0 };
    this.post(tab, me, channel, text, undefined, mentions, undefined, Date.now(), undefined, undefined, card);
    const seq = Number(this.sql.exec<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM messages WHERE author = ?", agent.id).one().seq ?? 0);
    return seq > before ? { ok: true, seq } : { ok: false, code: "empty" };
  }

  /**
   * An agent moving its card on (its plan's next step): only its own, and only
   * a card of the same kind. False when there's no such card of its to change.
   */
  async agentCard(agentId: string, seq: number, card: AgentCard): Promise<boolean> {
    const row = this.sql.exec<{ channel: string; author: string; card: string | null }>("SELECT channel, author, card FROM messages WHERE seq = ?", seq).toArray()[0];
    if (!row || row.author !== agentId || typeof row.card !== "string") return false;
    if ((JSON.parse(row.card) as AgentCard).kind !== card.kind) return false;
    this.cardChanged(row.channel, seq, card);
    return true;
  }

  private cardChanged(channel: string, seq: number, card: AgentCard): void {
    this.sql.exec("UPDATE messages SET card = ? WHERE seq = ?", JSON.stringify(card), seq);
    this.deliver(channel, { t: "chat_card", seq, channel, card });
  }

  /**
   * What was said to an agent after `after` (a message's seq): direct messages
   * with it, mentions of it and replies to what it wrote, from people, oldest first. Its own messages,
   * cards and meetings aren't for it to answer. One that mentions it in a channel brings what was said just before.
   */
  async agentInbox(agentId: string, after: number, limit = 20): Promise<{ messages: AgentMail[]; last: number }> {
    const rows = this.sql
      .exec<MessageRow>(
        `SELECT ${COLUMNS} FROM messages
         WHERE seq > ? AND author != ? AND meeting IS NULL AND talk IS NULL
           AND ((channel LIKE 'dm:%' AND instr(channel, ?) > 0) OR instr(COALESCE(mentions, ''), ?) > 0
             OR reply_to IN (SELECT seq FROM messages WHERE author = ?))
         ORDER BY seq LIMIT ?`,
        after,
        agentId,
        agentId,
        JSON.stringify(agentId),
        agentId,
        limit,
      )
      .toArray();
    this.sql.exec("INSERT OR IGNORE INTO agents (id) VALUES (?)", agentId);
    const messages: AgentMail[] = this.withReplies(rows, rows.map((row) => toMessage(row)));
    const given = new Set(messages.map((message) => message.seq));
    for (const message of messages) {
      if (isDm(message.channel) || !message.mentions?.includes(agentId)) continue;
      const before = this.saidBefore(message, given);
      if (before.length) message.before = before;
    }
    const last = Number(this.sql.exec<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM messages").one().seq ?? 0);
    const seen = new Map<string, number>();
    for (const message of messages) {
      this.markRead(agentId, message.channel, message.seq);
      seen.set(message.channel, Math.max(seen.get(message.channel) ?? 0, message.seq));
    }
    // It reached the model: whoever wrote to it directly sees so.
    for (const [channel, seq] of seen) {
      const pair = dmMembers(channel);
      if (!pair) continue;
      for (const other of this.ctx.getWebSockets()) {
        const who = this.attachmentOf(other);
        if (who && who.userId !== agentId && pair.includes(who.userId)) this.send(other, { t: "chat_seen", channel, userId: agentId, seq });
      }
    }
    return { messages, last: messages.length ? messages[messages.length - 1].seq : Math.max(after, last) };
  }

  /** The last few messages in a channel before this one, oldest first, without those `given` already (and those are given from here on). */
  private saidBefore(message: ChatMessage, given: Set<number>): NonNullable<AgentMail["before"]> {
    const rows = this.sql
      .exec<{ seq: number; author: string; author_name: string; body: string }>(
        `SELECT seq, author, author_name, body FROM messages
         WHERE channel = ? AND seq < ? AND at >= ? AND meeting IS NULL AND talk IS NULL AND body != ''
         ORDER BY seq DESC LIMIT ?`,
        message.channel,
        message.seq,
        message.at - AGENT_BEFORE_MS,
        AGENT_BEFORE_MAX,
      )
      .toArray()
      .filter((row) => !given.has(Number(row.seq)))
      .reverse();
    for (const row of rows) given.add(Number(row.seq));
    return rows.map((row) => ({ author: String(row.author), authorName: String(row.author_name), body: String(row.body).slice(0, AGENT_BEFORE_BODY) }));
  }

  /** In a direct message with an agent, the last message it has picked up. */
  private agentSeen(channel: string, me: string): { userId: string; seq: number } | null {
    const pair = dmMembers(channel);
    const other = pair?.find((one) => one !== me);
    if (!other || !this.sql.exec("SELECT 1 FROM agents WHERE id = ?", other).toArray().length) return null;
    const row = this.sql.exec<{ seq: number }>("SELECT seq FROM reads WHERE member = ? AND channel = ?", other, channel).toArray()[0];
    return row ? { userId: other, seq: Number(row.seq) } : null;
  }

  /** Whether an agent is writing a reply in a conversation, shown like anyone's typing. */
  async agentTyping(agent: { id: string; name: string }, channel: string, on: boolean): Promise<void> {
    if (this.lobby || !this.mayPost(agent.id, channel)) return;
    const pair = dmMembers(channel);
    for (const other of this.ctx.getWebSockets()) {
      const who = this.attachmentOf(other);
      if (!who || who.userId === agent.id || (pair && !pair.includes(who.userId))) continue;
      this.send(other, { t: "chat_typing", channel, userId: agent.id, name: agent.name, on });
    }
  }

  /**
   * The main meeting changed: who is in it now, as the floor counts them. The
   * first person in starts a card in #general, the others join it, and the
   * last one out ends it. A card still open from before (the floor restarted
   * while it was going) ends when the floor next says nobody's in.
   */
  async mainMeeting(here: Array<{ id: string; name: string }>, now: number): Promise<void> {
    if (this.lobby) return;
    const last = this.sql
      .exec<{ seq: number; meeting: string }>(
        "SELECT seq, meeting FROM messages WHERE channel = ? AND meeting IS NOT NULL ORDER BY seq DESC LIMIT 1",
        GENERAL_CHANNEL,
      )
      .toArray()[0];
    const open = last ? (JSON.parse(last.meeting) as ChatMeeting) : null;
    const going = open && !open.ended ? open : null;

    if (!here.length) {
      if (!going || !last) return;
      return this.meetingChanged(Number(last.seq), { ...going, ended: now, here: [] });
    }

    if (!going || !last) {
      const meeting: ChatMeeting = { started: now, people: here.slice(0, MEETING_PEOPLE_MAX), here: here.map((one) => one.id) };
      const first = here[0];
      this.ensureChannel(GENERAL_CHANNEL, first.id, now);
      this.sql.exec(
        "INSERT INTO messages (channel, author, author_name, body, at, meeting) VALUES (?, ?, ?, '', ?, ?)",
        GENERAL_CHANNEL,
        first.id,
        first.name,
        now,
        JSON.stringify(meeting),
      );
      const seq = Number(this.sql.exec<{ seq: number }>("SELECT last_insert_rowid() AS seq").one().seq);
      this.deliver(GENERAL_CHANNEL, {
        t: "chat_new",
        message: { seq, channel: GENERAL_CHANNEL, author: first.id, authorName: first.name, body: "", at: now, meeting },
      });
      return;
    }

    const known = new Set(going.people.map((one) => one.id));
    const people = [...going.people, ...here.filter((one) => !known.has(one.id))].slice(0, MEETING_PEOPLE_MAX);
    const ids = here.map((one) => one.id);
    if (people.length === going.people.length && ids.join() === going.here.join()) return;
    this.meetingChanged(Number(last.seq), { ...going, people, here: ids });
  }

  private meetingChanged(seq: number, meeting: ChatMeeting): void {
    this.sql.exec("UPDATE messages SET meeting = ? WHERE seq = ?", JSON.stringify(meeting), seq);
    this.deliver(GENERAL_CHANNEL, { t: "chat_meeting", seq, channel: GENERAL_CHANNEL, meeting });
  }

  /** The office was closed: everything about its chat goes. */
  async forget(): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(CloseCode.RoomClosed, "room_closed");
      } catch {
        // Already gone.
      }
    }
    this.unfile(this.allFiles());
    this.sql.exec("DELETE FROM messages");
    this.sql.exec("DELETE FROM channels");
    this.sql.exec("DELETE FROM reads");
    this.sql.exec("DELETE FROM reactions");
    this.sql.exec("DELETE FROM people");
  }

  /** Keeps each channel to its last messages, and their files and reactions with them. The demo office's chat only. */
  async trim(keep = CHANNEL_HISTORY_MAX): Promise<string[]> {
    const channels = this.sql.exec<{ channel: string }>("SELECT DISTINCT channel FROM messages").toArray();
    const dropped: string[] = [];
    for (const { channel } of channels) {
      const rows = this.sql
        .exec<{ files: string | null }>(
          `SELECT files FROM messages WHERE channel = ?1 AND seq <= (
             SELECT seq FROM messages WHERE channel = ?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2
           )`,
          channel,
          keep,
        )
        .toArray();
      if (!rows.length) continue;
      for (const row of rows) dropped.push(...keysOf(row.files));
      // Their reactions with them, not left behind for messages that are gone.
      this.sql.exec(
        `DELETE FROM reactions WHERE seq IN (
           SELECT seq FROM messages WHERE channel = ?1 AND seq <= (
             SELECT seq FROM messages WHERE channel = ?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2
           )
         )`,
        channel,
        keep,
      );
      this.sql.exec(
        `DELETE FROM messages WHERE channel = ?1 AND seq <= (
           SELECT seq FROM messages WHERE channel = ?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2
         )`,
        channel,
        keep,
      );
    }
    this.unfile(dropped);
    return dropped;
  }

  /** Files go from R2 with their messages. A failed delete leaves a file nobody can reach, never a broken message. */
  private unfile(keys: string[]): void {
    if (!keys.length || !this.env.FILES) return;
    for (let at = 0; at < keys.length; at += 1000) {
      const batch = keys.slice(at, at + 1000);
      this.ctx.waitUntil(this.env.FILES.delete(batch).catch((error: unknown) => console.error("chat: couldn't delete files", error)));
    }
  }

  private allFiles(): string[] {
    return this.sql
      .exec<{ files: string | null }>("SELECT files FROM messages WHERE files IS NOT NULL")
      .toArray()
      .flatMap((row) => keysOf(row.files));
  }

  // -- the work ------------------------------------------------------------

  private post(
    socket: WebSocket,
    me: Attachment,
    channel: string,
    body: unknown,
    files: unknown,
    mentions: unknown,
    replyTo: unknown,
    now: number,
    rawNonce?: unknown,
    quote?: unknown,
    card?: AgentCard,
  ): void {
    const tagged = nonceOf(rawNonce);
    const nonce = tagged.nonce;
    const text = typeof body === "string" ? body.trim().slice(0, CHAT_BODY_MAX) : "";
    if (this.lobby && Array.isArray(files) && files.length) return this.send(socket, { t: "chat_error", code: "offices_only", ...tagged });
    const shared = this.lobby ? [] : parseFiles(files, this.office);
    if (!text && !shared.length) return;
    const named = parseMentions(mentions, me.userId);
    if (!this.mayPost(me.userId, channel)) return this.send(socket, { t: "chat_error", code: "no_such_channel", ...tagged });
    if (this.lobby && isDm(channel)) return this.pass(socket, me, channel, text, now, nonce, replyTo, quote);

    // Sent again after a dropped connection, and it had got through: the one posted, to this tab only.
    if (nonce) {
      const posted = this.sql
        .exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE author = ? AND nonce = ?`, me.userId, nonce)
        .toArray()[0];
      if (posted) return this.send(socket, { t: "chat_new", message: this.withReplies([posted], [toMessage(posted)])[0] });
    }
    // A file another message already has (someone else's, copied from what they sent): not yours to send again, and
    // deleting your message would delete theirs with it.
    if (shared.some((file) => this.fileInUse(file.key))) return this.send(socket, { t: "chat_error", code: "bad_files", ...tagged });

    this.ensureChannel(channel, me.userId, now);
    if (this.office && now - this.activeAt > HOUR_MS) {
      this.activeAt = now;
      this.ctx.waitUntil(markActive(this.env.DB, this.office, now).run().catch(() => (this.activeAt = 0)));
    }
    // A reply answers a message in the same conversation, or nothing.
    const answered =
      typeof replyTo === "number" && Number.isInteger(replyTo)
        ? this.sql.exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE seq = ? AND channel = ?`, replyTo, channel).toArray()[0]
        : undefined;
    this.sql.exec(
      "INSERT INTO messages (channel, author, author_name, body, files, mentions, at, reply_to, nonce, card) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      channel,
      me.userId,
      me.name,
      text,
      shared.length ? JSON.stringify(shared) : null,
      named.length ? JSON.stringify(named) : null,
      now,
      answered ? Number(answered.seq) : null,
      nonce ?? null,
      card ? JSON.stringify(card) : null,
    );
    const seq = Number(this.sql.exec<{ seq: number }>("SELECT last_insert_rowid() AS seq").one().seq);
    const message: ChatMessage = {
      seq,
      channel,
      author: me.userId,
      authorName: me.name,
      body: text,
      at: now,
      ...(shared.length ? { files: shared } : {}),
      ...(named.length ? { mentions: named } : {}),
      ...(answered ? { reply: replyOf(Number(answered.seq), answered) } : {}),
      ...(card ? { card } : {}),
      ...tagged,
    };

    // Your own message counts as read, so your unread badge stays quiet.
    this.markRead(me.userId, channel, seq);
    this.deliver(channel, { t: "chat_new", message });
    this.reachAway(message);
    this.ring(message, answered ? String(answered.author) : null);
    // An answer to an agent's question: its card shows which, and takes no other.
    if (answered && String(answered.author) !== me.userId && typeof answered.card === "string") {
      const asked = JSON.parse(answered.card) as AgentCard;
      if (asked.kind === "ask" && asked.answer === undefined) this.cardChanged(channel, Number(answered.seq), { ...asked, answer: text.slice(0, 200) });
    }

    // The demo office's history trims itself as it grows (it also keeps only a week). An office's is kept whole:
    // nothing is deleted, and Pro shows all of it (docs/pricing.md).
    if (this.lobby && seq % TRIM_EVERY === 0) this.trim();

    if (this.lobby) this.ctx.waitUntil(this.keepAWeek(now));
  }

  /**
   * Someone asked someone else to talk, from the floor: a card in their direct
   * messages (ChatMessage.talk), so it's there afterwards, missed or not, to
   * talk back from. In the lobby it's passed along like any direct message
   * there, to their open tabs, never stored. Not pushed anywhere: the ask
   * itself reached them on the floor.
   */
  private askedToTalk(me: Attachment, userId: unknown, now: number): void {
    if (typeof userId !== "string" || !userId || userId === me.userId) return;
    const channel = dmChannelId(me.userId, userId);
    if (!this.mayPost(me.userId, channel)) return;
    if (this.lobby) {
      const here = this.ctx.getWebSockets().some((one) => this.attachmentOf(one)?.userId === userId);
      if (!here) return;
      const message: ChatMessage = { seq: -(now * 1000 + (this.passing++ % 1000)), channel, author: me.userId, authorName: me.name, body: "", at: now, passing: true, talk: true };
      return this.deliver(channel, { t: "chat_new", message });
    }
    this.ensureChannel(channel, me.userId, now);
    this.sql.exec("INSERT INTO messages (channel, author, author_name, body, at, talk) VALUES (?, ?, ?, '', ?, 1)", channel, me.userId, me.name, now);
    const seq = Number(this.sql.exec<{ seq: number }>("SELECT last_insert_rowid() AS seq").one().seq);
    this.markRead(me.userId, channel, seq);
    this.deliver(channel, { t: "chat_new", message: { seq, channel, author: me.userId, authorName: me.name, body: "", at: now, talk: true } });
  }

  /**
   * The agents a message is for (the ones agentInbox would give it to) have
   * mail: said in their rows, where whoever waits for them looks. The number is
   * the message's own, so writes crossing each other can't lose one, and an
   * agent is asked for real now and then anyway (AGENT_CHECK_MS), should this fail.
   */
  private ring(message: ChatMessage, answered: string | null): void {
    if (this.lobby) return;
    const wanted = new Set([...(dmMembers(message.channel) ?? []), ...(message.mentions ?? []), ...(answered ? [answered] : [])]);
    wanted.delete(message.author);
    const agents = [...wanted].filter((id) => this.sql.exec("SELECT 1 FROM agents WHERE id = ?", id).toArray().length);
    if (!agents.length) return;
    const mail = this.env.DB.prepare("UPDATE agents SET mail = ?1 WHERE id = ?2 AND mail < ?1");
    this.ctx.waitUntil(this.env.DB.batch(agents.map((id) => mail.bind(message.seq, id))).catch((error: unknown) => console.error("chat: couldn't tell an agent it has mail", error)));
  }

  /**
   * A direct message, or a mention, reaches the devices of whoever it's for
   * that don't have the office open, as a push (push.ts); a tab that's open
   * says it itself (the app's DesktopAlerts). Never in the lobby.
   */
  private reachAway(message: ChatMessage): void {
    if (this.lobby || !this.office) return;
    const pair = dmMembers(message.channel);
    const wanted = pair ? pair.filter((id) => id !== message.author) : (message.mentions ?? []);
    if (!wanted.length) return;
    const voice = message.files?.find(isVoice);
    const text = voice && !message.body ? `🎤 ${clockOf(voice.duration ?? 0)}` : gist(message.body, message.files ?? []);
    const payload = {
      title: isDm(message.channel) ? message.authorName : `${message.authorName} · #${message.channel}`,
      body: text.length > 160 ? `${text.slice(0, 160)}…` : text,
      tag: `chat:${message.channel}`,
      url: `/office/${this.office}/chat/${encodeURIComponent(message.channel)}`,
    };
    this.ctx.waitUntil(
      pushTo(this.env, wanted, payload, { office: this.office, except: this.openSessions() }).catch((error: unknown) => console.error("chat: push failed", error)),
    );
  }

  /**
   * A direct message in the lobby: straight to the other person's open tabs
   * and your own, and nowhere else. Its number is below zero, so it never
   * meets a stored message's.
   */
  private passing = 0;
  private passed = new Map<string, ChatMessage>();
  private pass(socket: WebSocket, me: Attachment, channel: string, text: string, now: number, nonce?: string, replyTo?: unknown, quote?: unknown): void {
    const again = nonce ? this.passed.get(`${me.userId}:${nonce}`) : undefined;
    if (again) return this.send(socket, { t: "chat_new", message: again });
    const pair = dmMembers(channel)!;
    const other = pair[0] === me.userId ? pair[1] : pair[0];
    const theirs = this.ctx.getWebSockets().map((one) => this.attachmentOf(one)).find((one) => one?.userId === other);
    if (!theirs) return this.send(socket, { t: "chat_error", code: "not_here", ...nonceOf(nonce) });
    // Answering one said here a moment ago: the room kept none of it, so it's quoted from the page that answers,
    // by one of the two of them, under the name the room knows them by.
    const said = quote as { author?: unknown; body?: unknown } | undefined;
    const by = said?.author === me.userId ? me : said?.author === other ? theirs : null;
    const reply =
      typeof replyTo === "number" && replyTo < 0
        ? by && typeof said?.body === "string"
          ? { seq: replyTo, author: by.userId, authorName: by.name, body: said.body.slice(0, REPLY_SNIPPET) }
          : { seq: replyTo, gone: true as const }
        : undefined;
    const message: ChatMessage = {
      seq: -(now * 1000 + (this.passing++ % 1000)),
      channel,
      author: me.userId,
      authorName: me.name,
      body: text,
      at: now,
      passing: true,
      ...nonceOf(nonce),
      ...(reply ? { reply } : {}),
    };
    if (nonce) {
      this.passed.set(`${me.userId}:${nonce}`, message);
      if (this.passed.size > PASSED_KEPT) this.passed.delete(this.passed.keys().next().value!);
    }
    this.deliver(channel, { t: "chat_new", message });
  }

  /** Anyone can change what they said, anywhere they can still post. */
  private edit(me: Attachment, seq: number, body: unknown, channel: unknown, mentions: unknown, now: number): void {
    const text = typeof body === "string" ? body.trim().slice(0, CHAT_BODY_MAX) : "";
    if (!text || !Number.isFinite(seq)) return;
    const named = parseMentions(mentions, me.userId);
    const change = { t: "chat_edited", seq, body: text, edited: now, by: me.userId, ...(named.length ? { mentions: named } : {}) } as const;
    if (seq < 0) return this.passChange(me, channel, (dm) => ({ ...change, channel: dm }));
    const row = this.ownMessage(me, seq);
    if (!row) return;
    this.sql.exec(
      "UPDATE messages SET body = ?, mentions = ?, edited_at = ? WHERE seq = ?",
      text,
      named.length ? JSON.stringify(named) : null,
      now,
      seq,
    );
    this.deliver(row.channel, { ...change, channel: row.channel });
  }

  /** And take it back: unsent, it goes for everyone. */
  private remove(me: Attachment, seq: number, channel: unknown): void {
    if (!Number.isFinite(seq)) return;
    if (seq < 0) return this.passChange(me, channel, (dm) => ({ t: "chat_deleted", seq, channel: dm, by: me.userId }));
    const row = this.ownMessage(me, seq);
    if (!row) return;
    this.drop(seq, row.channel, me.userId);
  }

  private drop(seq: number, channel: string, by: string): void {
    const row = this.sql.exec<{ files: string | null }>("SELECT files FROM messages WHERE seq = ?", seq).toArray()[0];
    this.sql.exec("DELETE FROM reactions WHERE seq = ?", seq);
    this.sql.exec("DELETE FROM messages WHERE seq = ?", seq);
    // Its files go, unless another message still has one.
    this.unfile(keysOf(row?.files ?? null).filter((key) => !this.fileInUse(key)));
    this.deliver(channel, { t: "chat_deleted", seq, channel, by });
  }

  /** Whether a message here has this file (keys are random, so finding the key in a message's files is finding it). */
  private fileInUse(key: string): boolean {
    return this.sql.exec("SELECT 1 FROM messages WHERE files IS NOT NULL AND instr(files, ?) > 0 LIMIT 1", key).toArray().length > 0;
  }

  private ownMessage(me: Attachment, seq: number): { channel: string } | null {
    const row = this.sql
      .exec<{ channel: string; author: string }>("SELECT channel, author FROM messages WHERE seq = ? AND meeting IS NULL AND talk IS NULL", seq)
      .toArray()[0];
    if (!row || row.author !== me.userId || !this.mayPost(me.userId, String(row.channel))) return null;
    return { channel: String(row.channel) };
  }

  /**
   * A change to a lobby direct message, which was never written down: passed to
   * the two people like the message was. Nothing here can say who wrote it, so
   * it carries who sent the change, and clients only apply it to that person's line.
   */
  private passChange(me: Attachment, channel: unknown, message: (dm: string) => ChatServerMessage): void {
    if (!this.lobby || typeof channel !== "string" || !dmMembers(channel)?.includes(me.userId)) return;
    this.deliver(channel, message(channel));
  }

  // -- for the admin page, through tinyfloor-api ---------------------------

  /** The lobby's channels, and a page of one of them. */
  async moderationPage(channel: string, before?: number): Promise<LobbyChatPage> {
    const counts = new Map(
      this.sql
        .exec<{ channel: string; n: number; last: number }>("SELECT channel, COUNT(*) AS n, MAX(at) AS last FROM messages GROUP BY channel")
        .toArray()
        .map((row) => [String(row.channel), { messages: Number(row.n), lastAt: Number(row.last) }]),
    );
    const channels = LOBBY_CHANNELS.map((id) => ({ id, ...(counts.get(id) ?? { messages: 0, lastAt: null }) }));
    const open = (LOBBY_CHANNELS as readonly string[]).includes(channel) ? channel : LOBBY_CHANNELS[0];
    const rows = this.sql
      .exec<MessageRow>(
        `SELECT ${COLUMNS} FROM messages
         WHERE channel = ? AND seq < ? ORDER BY seq DESC LIMIT ?`,
        open,
        before ?? Number.MAX_SAFE_INTEGER,
        CHAT_PAGE + 1,
      )
      .toArray();
    const page = rows.slice(0, CHAT_PAGE).reverse();
    return { channels, channel: open, messages: this.withReplies(page, page.map((row) => toMessage(row))), more: rows.length > CHAT_PAGE };
  }

  /** Changes or takes down any message; everyone connected sees it happen. */
  async moderate(seq: number, change: { body: string } | { remove: true }): Promise<boolean> {
    const row = this.sql.exec<{ channel: string }>("SELECT channel FROM messages WHERE seq = ?", seq).toArray()[0];
    if (!row) return false;
    const channel = String(row.channel);
    if ("remove" in change) {
      this.drop(seq, channel, MODERATOR);
      return true;
    }
    const text = typeof change.body === "string" ? change.body.trim().slice(0, CHAT_BODY_MAX) : "";
    if (!text) return false;
    const now = Date.now();
    this.sql.exec("UPDATE messages SET body = ?, edited_at = ? WHERE seq = ?", text, now, seq);
    this.deliver(channel, { t: "chat_edited", seq, channel, body: text, edited: now, by: MODERATOR });
    return true;
  }

  /** The lobby forgets: once a day, anything older than a week goes. */
  async alarm(): Promise<void> {
    if (!this.lobby) return;
    const now = Date.now();
    const cutoff = now - LOBBY_RETENTION_DAYS * DAY_MS;
    this.sql.exec("DELETE FROM reactions WHERE seq IN (SELECT seq FROM messages WHERE at < ?)", cutoff);
    this.sql.exec("DELETE FROM messages WHERE at < ?", cutoff);
    // Guests come and go; who they were goes with their messages.
    this.sql.exec("DELETE FROM reads WHERE member IN (SELECT id FROM people WHERE seen_at < ?)", cutoff);
    this.sql.exec("DELETE FROM people WHERE seen_at < ?", cutoff);
    const left = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM messages").one().n;
    if (Number(left) > 0) await this.ctx.storage.setAlarm(now + DAY_MS);
  }

  /** The first message after a quiet spell starts the daily clean-up again. */
  private async keepAWeek(now: number): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + DAY_MS);
  }

  /** The oldest a message can be for them to read it: their plan's days back, or the beginning. */
  private since(me: Attachment): number {
    return me.history ? Date.now() - me.history * DAY_MS : 0;
  }

  private page(socket: WebSocket, me: Attachment, channel: string, before?: number, to?: number): void {
    if (!this.mayPost(me.userId, channel)) return;
    const below = typeof before === "number" && Number.isFinite(before) ? before : Number.MAX_SAFE_INTEGER;
    const since = this.since(me);
    // Back to a message (a search result): everything down to it, and a few before it for context.
    const reach =
      typeof to === "number" && Number.isFinite(to)
        ? Number(
            this.sql
              .exec<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND seq < ? AND seq >= ? AND at >= ?", channel, below, to, since)
              .one().n,
          ) + 10
        : CHAT_PAGE;
    const size = Math.min(Math.max(reach, CHAT_PAGE), JUMP_MAX);
    const rows = this.sql
      .exec<MessageRow>(
        `SELECT ${COLUMNS} FROM messages
         WHERE channel = ? AND seq < ? AND at >= ? ORDER BY seq DESC LIMIT ?`,
        channel,
        below,
        since,
        size + 1,
      )
      .toArray();
    const more = rows.length > size;
    const page = rows.slice(0, size).reverse();
    const reactions = this.reactionsFor(page.map((row) => row.seq));
    // At the end of what they can read: whether there's more before it, held back. Only that it's there, never what.
    // (The channel's first message says, one step down its index.)
    const first = !more && me.history ? this.sql.exec<{ at: number }>("SELECT at FROM messages WHERE channel = ? ORDER BY seq LIMIT 1", channel).toArray()[0] : undefined;
    const held = first && Number(first.at) < since ? me.history : undefined;
    const seen = this.agentSeen(channel, me.userId);
    this.send(socket, {
      t: "chat_page",
      channel,
      more,
      ...(held ? { held } : {}),
      ...(seen ? { seen } : {}),
      messages: this.withReplies(page, page.map((row) => toMessage(row, reactions.get(row.seq))), since),
    });
  }

  /**
   * Someone is writing, or stopped: passed to the others in the conversation,
   * never stored. In the demo office it goes to everyone there, so visitors see
   * the floor alive: a direct message's words still reach only its two people.
   * An "on" from one person goes at most every couple of seconds, however
   * often their browser says it; an "off" always goes.
   */
  private typing(socket: WebSocket, me: Attachment, channel: unknown, on: boolean, now: number): void {
    if (typeof channel !== "string" || !this.mayPost(me.userId, channel)) return;
    if (on) {
      if (now - (me.typedAt ?? 0) < 2000) return;
      me.typedAt = now;
      this.remember(socket, me);
    }
    const pair = this.lobby ? null : dmMembers(channel);
    for (const other of this.ctx.getWebSockets()) {
      const who = this.attachmentOf(other);
      if (!who || who.userId === me.userId || (pair && !pair.includes(who.userId))) continue;
      this.send(other, { t: "chat_typing", channel, userId: me.userId, name: me.name, on });
    }
  }

  /**
   * The messages these replies answer, looked up together, onto the messages
   * made from the same rows; one from before `since` is only said to be there.
   */
  private withReplies(rows: MessageRow[], messages: ChatMessage[], since = 0): ChatMessage[] {
    const wanted = [...new Set(rows.filter((row) => row.reply_to !== null).map((row) => Number(row.reply_to)))];
    if (!wanted.length) return messages;
    // In pieces: a query binds 100 values at most, and a page opened at a search result can hold hundreds of replies.
    const found = new Map<number, MessageRow>();
    for (let at = 0; at < wanted.length; at += 90) {
      const some = wanted.slice(at, at + 90);
      for (const row of this.sql.exec<MessageRow>(`SELECT ${COLUMNS} FROM messages WHERE seq IN (${some.map(() => "?").join(", ")})`, ...some)) {
        found.set(Number(row.seq), row);
      }
    }
    return messages.map((message, index) => {
      const to = rows[index].reply_to;
      if (to === null) return message;
      const row = found.get(Number(to));
      return { ...message, reply: row && Number(row.at) < since ? { seq: Number(to), held: true } : replyOf(Number(to), row) };
    });
  }

  /**
   * Words anywhere you can read: the office's channels and your own direct
   * messages, newest first, matched on what was said and on file names, with
   * case and accents folded.
   */
  private search(socket: WebSocket, me: Attachment, q: unknown): void {
    const words = typeof q === "string" ? q.trim().slice(0, 100) : "";
    if (fold(words).length < 2) return this.send(socket, { t: "chat_found", q: words, messages: [] });
    const needle = fold(words);
    const since = this.since(me);
    const terms = needle.match(/[\p{L}\p{N}]+/gu) ?? [];
    let rows: MessageRow[];
    if (terms.length && !UNSPACED.test(needle)) {
      // Every word, each as the start of a word said: "meet tomorrow" finds "Meeting's tomorrow?".
      const match = terms.map((term) => `"${term}"*`).join(" ");
      rows = this.sql
        .exec<MessageRow>(
          `SELECT ${COLUMNS} FROM messages_fts JOIN messages ON messages.seq = messages_fts.rowid
           WHERE messages_fts MATCH ? AND (channel NOT LIKE 'dm:%' OR instr(channel, ?) > 0) AND at >= ?
           ORDER BY seq DESC LIMIT ?`,
          match,
          me.userId,
          since,
          SEARCH_MAX * 4,
        )
        .toArray();
    } else {
      // Chinese, Japanese and Korean aren't written with spaces between words, so the index
      // can't split them: those are looked for in the newest messages, as anywhere in a word.
      // SQLite folds only ASCII case, so the narrowing is on what's cheap and the matching is done here.
      rows = this.sql
        .exec<MessageRow>(
          `SELECT ${COLUMNS} FROM messages
           WHERE (channel NOT LIKE 'dm:%' OR instr(channel, ?) > 0) AND at >= ?
           ORDER BY seq DESC LIMIT 20000`,
          me.userId,
          since,
        )
        .toArray()
        .filter((row) => parseStored(row.files).some((file) => fold(file.name).includes(needle)) || fold(String(row.body)).includes(needle));
    }
    const found: MessageRow[] = [];
    for (const row of rows) {
      if (found.length >= SEARCH_MAX) break;
      if (!this.mayPost(me.userId, String(row.channel))) continue;
      found.push(row);
    }
    this.send(socket, {
      t: "chat_found",
      q: words,
      ...(me.history ? { held: me.history } : {}),
      messages: this.withReplies(found, found.map((row) => toMessage(row)), since),
    });
  }

  private markRead(userId: string, channel: string, seq: number): void {
    if (!Number.isFinite(seq)) return;
    this.sql.exec(
      `INSERT INTO reads (member, channel, seq) VALUES (?, ?, ?)
       ON CONFLICT (member, channel) DO UPDATE SET seq = MAX(seq, excluded.seq)`,
      userId,
      channel,
      seq,
    );
  }

  private react(me: Attachment, seq: number, emoji: unknown, on: boolean, channel?: unknown): void {
    const mark = typeof emoji === "string" ? emoji.slice(0, 8) : "";
    if (!mark || !Number.isFinite(seq)) return;
    // A lobby direct message, never written down: the reaction is passed to the two of them like the message was.
    if (seq < 0) return this.passChange(me, channel, (dm) => ({ t: "chat_reacted", seq, channel: dm, emoji: mark, by: me.userId, on }));
    const row = this.sql.exec<{ channel: string }>("SELECT channel FROM messages WHERE seq = ?", seq).toArray()[0];
    // Only on a message in a conversation you're in: two other people's direct messages aren't yours to react to.
    if (!row || !this.mayPost(me.userId, String(row.channel))) return;
    if (on) {
      this.sql.exec("INSERT OR IGNORE INTO reactions (seq, member, emoji) VALUES (?, ?, ?)", seq, me.userId, mark);
    } else {
      this.sql.exec("DELETE FROM reactions WHERE seq = ? AND member = ? AND emoji = ?", seq, me.userId, mark);
    }
    this.deliver(row.channel, { t: "chat_reacted", seq, channel: row.channel, emoji: mark, by: me.userId, on });
  }

  private makeChannel(socket: WebSocket, me: Attachment, name: unknown, now: number): void {
    if (this.lobby) return this.send(socket, { t: "chat_error", code: "offices_only" });
    const clean = cleanChannelName(name);
    if (!clean) return this.send(socket, { t: "chat_error", code: "bad_name" });
    if (clean === GENERAL_CHANNEL) return this.send(socket, { t: "chat_error", code: "exists" });
    const already = this.sql.exec<ChannelRow>("SELECT id FROM channels WHERE id = ?", clean).toArray()[0];
    if (already) return this.send(socket, { t: "chat_error", code: "exists" });

    // Naming a channel is a deliberate act, so this one is written straight away.
    this.sql.exec(
      "INSERT INTO channels (id, kind, name, created_by, created_at) VALUES (?, 'channel', ?, ?, ?)",
      clean,
      clean,
      me.userId,
      now,
    );
    this.broadcast({ t: "chat_channel", channel: { id: clean, kind: "channel", name: clean, unread: 0 } });
  }

  private openDm(socket: WebSocket, me: Attachment, userId: unknown, now: number): void {
    if (typeof userId !== "string" || userId === me.userId) return;
    const id = dmChannelId(me.userId, userId);
    // The lobby's direct messages are never stored, so there is no channel to write down.
    if (!this.lobby) this.ensureChannel(id, me.userId, now);
    this.send(socket, { t: "chat_channel", channel: this.summary(id, me.userId, this.since(me)) });
  }

  /** A channel row appears the first time it is actually used. */
  private ensureChannel(id: string, by: string, now: number): void {
    const kind = isDm(id) ? "dm" : "channel";
    this.sql.exec(
      `INSERT INTO channels (id, kind, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
      id,
      kind,
      isDm(id) ? "" : id,
      by,
      now,
    );
  }

  /** Channels are the whole office's; a direct message is only its two people's. */
  private mayPost(userId: string, channel: string): boolean {
    if (typeof channel !== "string" || !channel) return false;
    const pair = dmMembers(channel);
    if (pair) return pair.includes(userId);
    if (this.lobby) return (LOBBY_CHANNELS as readonly string[]).includes(channel);
    return channel === GENERAL_CHANNEL || cleanChannelName(channel) === channel;
  }

  /** Everything this person should see in their sidebar. */
  private channelsFor(userId: string, since = 0): ChannelSummary[] {
    if (this.lobby) return LOBBY_CHANNELS.map((channel) => this.summary(channel, userId));
    const rows = this.sql
      .exec<ChannelRow>("SELECT id, kind, name, created_at FROM channels ORDER BY created_at")
      .toArray();
    const ids = new Set(rows.map((row) => row.id));
    const summaries: ChannelSummary[] = [];
    if (!ids.has(GENERAL_CHANNEL)) summaries.push(this.summary(GENERAL_CHANNEL, userId, since));
    for (const row of rows) {
      const pair = dmMembers(row.id);
      if (pair && !pair.includes(userId)) continue;
      summaries.push(this.summary(row.id, userId, since));
    }
    return summaries;
  }

  /** A channel in someone's sidebar: its last message and their unread, only from what their plan lets them read (`since`). */
  private summary(channel: string, userId: string, since = 0): ChannelSummary {
    const pair = dmMembers(channel);
    const other = pair ? (pair[0] === userId ? pair[1] : pair[0]) : undefined;
    const last = this.sql
      .exec<MessageRow>(
        "SELECT seq, author_name, body, files, at FROM messages WHERE channel = ? AND meeting IS NULL AND at >= ? ORDER BY seq DESC LIMIT 1",
        channel,
        since,
      )
      .toArray()[0];
    const read = this.sql
      .exec<{ seq: number }>("SELECT seq FROM reads WHERE member = ? AND channel = ?", userId, channel)
      .toArray()[0];
    const unread = this.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND seq > ? AND author != ? AND meeting IS NULL AND at >= ?",
        channel,
        read?.seq ?? 0,
        userId,
        since,
      )
      .one().n;
    // In a channel, the unread ones that mention you: what's counted there, the rest only make it bold.
    const mentions = pair
      ? 0
      : Number(
          this.sql
            .exec<{ n: number }>(
              `SELECT COUNT(*) AS n FROM messages
               WHERE channel = ? AND seq > ? AND author != ? AND mentions IS NOT NULL AND at >= ?
                 AND EXISTS (SELECT 1 FROM json_each(messages.mentions) WHERE value = ?)`,
              channel,
              read?.seq ?? 0,
              userId,
              since,
              userId,
            )
            .one().n,
        );

    return {
      id: channel,
      kind: pair ? "dm" : "channel",
      name: pair ? this.nameOf(other!) : channel,
      ...(other ? { withId: other } : {}),
      unread: Number(unread),
      ...(mentions ? { mentions } : {}),
      ...(last
        ? { lastAt: Number(last.at), lastBy: String(last.author_name), lastBody: gist(String(last.body), parseStored(last.files)) }
        : {}),
    };
  }

  private nameOf(userId: string): string {
    const row = this.sql.exec<{ name: string }>("SELECT name FROM people WHERE id = ?", userId).toArray()[0];
    return row?.name ?? "Someone";
  }

  private reactionsFor(seqs: number[]): Map<number, Record<string, string[]>> {
    const found = new Map<number, Record<string, string[]>>();
    if (!seqs.length) return found;
    const rows = this.sql
      .exec<{ seq: number; member: string; emoji: string }>(
        `SELECT seq, member, emoji FROM reactions WHERE seq BETWEEN ? AND ?`,
        Math.min(...seqs),
        Math.max(...seqs),
      )
      .toArray();
    for (const row of rows) {
      const message = found.get(row.seq) ?? {};
      message[row.emoji] = [...(message[row.emoji] ?? []), row.member];
      found.set(row.seq, message);
    }
    return found;
  }

  /** A channel goes to everyone connected; a direct message to its two people. */
  private deliver(channel: string, message: ChatServerMessage): void {
    const pair = dmMembers(channel);
    for (const socket of this.ctx.getWebSockets()) {
      const who = this.attachmentOf(socket);
      if (!who) continue;
      if (pair && !pair.includes(who.userId)) continue;
      this.send(socket, message);
    }
  }

  private broadcast(message: ChatServerMessage): void {
    for (const socket of this.ctx.getWebSockets()) this.send(socket, message);
  }

  private send(socket: WebSocket, message: ChatServerMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // The socket went away between the check and the send.
    }
  }

  private attachmentOf(socket: WebSocket): Attachment | null {
    let attachment = this.attachments.get(socket);
    if (!attachment) {
      attachment = (socket.deserializeAttachment() as Attachment | null) ?? undefined;
      if (attachment) this.attachments.set(socket, attachment);
    }
    return attachment ?? null;
  }

  private remember(socket: WebSocket, attachment: Attachment): void {
    this.attachments.set(socket, attachment);
    socket.serializeAttachment(attachment);
  }
}

/** Files for a message: well formed, kept under this office, a few at most. */
function parseFiles(files: unknown, office: string | null): ChatFile[] {
  if (!office || !Array.isArray(files)) return [];
  const prefix = `att/${office}/`;
  const found: ChatFile[] = [];
  for (const file of files.slice(0, FILES_PER_MESSAGE) as Array<Partial<ChatFile> | null>) {
    if (!file || typeof file.key !== "string" || !file.key.startsWith(prefix)) continue;
    if (!/^[\w-]{8,64}(\.[a-z0-9]{1,8})?$/.test(file.key.slice(prefix.length))) continue;
    const size = Number(file.size);
    if (!Number.isFinite(size) || size <= 0 || size > FILE_MAX) continue;
    const name = typeof file.name === "string" && file.name.trim() ? file.name.trim().slice(0, 200) : "file";
    const type = typeof file.type === "string" && file.type ? file.type.slice(0, 100) : "application/octet-stream";
    const width = Number(file.width);
    const height = Number(file.height);
    const sized = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    found.push({
      key: file.key,
      name,
      size: Math.round(size),
      type,
      ...(sized ? { width: Math.round(width), height: Math.round(height) } : {}),
      ...voiceOf(file, type),
    });
  }
  return found;
}

/** "0:12": how long a voice message plays. */
function clockOf(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

/** A voice message's length and waveform, when a sound file says it is one and both are sound. */
function voiceOf(file: Partial<ChatFile>, type: string): Pick<ChatFile, "duration" | "peaks"> {
  if (!type.startsWith("audio/")) return {};
  const duration = Number(file.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > VOICE_MAX_SECONDS + 1) return {};
  const peaks = Array.isArray(file.peaks)
    ? file.peaks.slice(0, VOICE_PEAKS).map((peak) => Math.max(0, Math.min(100, Math.round(Number(peak) || 0))))
    : [];
  return { duration: Math.round(duration * 10) / 10, ...(peaks.length ? { peaks } : {}) };
}

/** A message in a line of its own, for a notification or the channel list: its words, or what it carries. */
function gist(body: string, files: ChatFile[]): string {
  if (body) return plainMessage(body);
  if (files.some(isVoice)) return "🎤";
  return files.map((file) => `📎 ${file.name}`).join(", ");
}

/** Who a message mentions: ids, each once, never its author, a handful at most. */
function parseMentions(mentions: unknown, author: string): string[] {
  if (!Array.isArray(mentions)) return [];
  const ids = mentions.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64 && id !== author);
  return [...new Set(ids)].slice(0, MENTIONS_MAX);
}

function parseStored(files: SqlStorageValue): ChatFile[] {
  if (typeof files !== "string") return [];
  try {
    return JSON.parse(files) as ChatFile[];
  } catch {
    return [];
  }
}

function keysOf(files: SqlStorageValue): string[] {
  return parseStored(files).map((file) => file.key);
}

/** For matching: case and accents folded, so "cafe" finds "Café". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** A reply's view of the message it answers: who and how it begins, or that it was deleted. */
function replyOf(seq: number, row: MessageRow | undefined): ChatReply {
  if (!row) return { seq, gone: true };
  const files = parseStored(row.files).length;
  return {
    seq,
    author: String(row.author),
    authorName: String(row.author_name),
    body: String(row.body).slice(0, REPLY_SNIPPET),
    ...(files ? { files } : {}),
  };
}

function toMessage(row: MessageRow, reactions?: Record<string, string[]>): ChatMessage {
  const files = parseStored(row.files);
  const mentions = typeof row.mentions === "string" ? (JSON.parse(row.mentions) as string[]) : [];
  return {
    seq: Number(row.seq),
    channel: String(row.channel),
    author: String(row.author),
    authorName: String(row.author_name),
    body: String(row.body),
    at: Number(row.at),
    ...(files.length ? { files } : {}),
    ...(mentions.length ? { mentions } : {}),
    ...(reactions ? { reactions } : {}),
    ...(row.edited_at ? { edited: Number(row.edited_at) } : {}),
    ...(typeof row.meeting === "string" ? { meeting: JSON.parse(row.meeting) as ChatMeeting } : {}),
    ...(typeof row.nonce === "string" ? { nonce: row.nonce } : {}),
    ...(row.talk ? { talk: true as const } : {}),
    ...(typeof row.card === "string" ? { card: JSON.parse(row.card) as AgentCard } : {}),
  };
}

/** A sender's id for a message, when it's a proper one, ready to spread into what's sent back. */
function nonceOf(value: unknown): { nonce?: string } {
  return typeof value === "string" && NONCE.test(value) ? { nonce: value } : {};
}
