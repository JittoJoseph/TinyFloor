"use client";

import { plainMessage } from "shared-protocol/chatFormat";
import { HEARTBEAT_PONG } from "shared-protocol/messages";
import {
  GENERAL_CHANNEL,
  REPLY_SNIPPET,
  TYPING_EVERY_MS,
  TYPING_SHOWN_MS,
  dmChannelId,
  type ChannelSummary,
  type ChatClientMessage,
  type ChatFile,
  type ChatMessage,
  type ChatServerMessage,
  isDm,
  isVoice,
} from "shared-protocol/chat";
import type { RoomTicket } from "web-shared/lib/api";
import { playSound } from "./sounds";
import { help } from "./help";
import { seatWaitChanged } from "./seatWait";
import { track } from "web-shared/lib/analytics";
import { lastConversation } from "./chatMemory";
import { floorChatWith } from "./floorChat";
import { Lifeline, OPEN_WITHIN_MS, STEADY_AFTER_MS, onReconnectHint, retryDelay } from "./socketLife";

/** No word back this long after a message went out on an open socket, and it's said to have not been sent. */
const SEND_WITHIN_MS = 10_000;

/**
 * Something you said, shown straight away while it's on its way (the way Zulip
 * echoes a message locally), until the room's copy takes its place. `failed`:
 * the room refused it ("error"), or never answered ("timeout"); one that timed
 * out goes again by itself when the connection comes back.
 */
export interface PendingMessage {
  nonce: string;
  channel: string;
  body: string;
  files?: ChatFile[];
  mentions?: string[];
  replyTo?: number;
  /** Who said the lobby direct message answered, and what (ChatClientMessage chat_send). */
  quote?: { author: string; body: string };
  at: number;
  failed?: "error" | "timeout";
}

/** What a search found, and the days it looked back through when the office's plan keeps it to them. */
export interface Found {
  messages: ChatMessage[];
  held?: number;
}

export interface ChatState {
  ready: boolean;
  me: string;
  channels: ChannelSummary[];
  /** Messages we have, oldest first, per channel. */
  history: Record<string, ChatMessage[]>;
  /** Channels with older messages still on the server. */
  more: Record<string, boolean>;
  /** Channels with messages older than the office's plan shows: the days it shows (chat.ts history). */
  held: Record<string, number>;
  /** For the badge on the rail: unread direct messages, and channel messages that mention you. */
  unread: number;
  /** The chat asked us to slow down; said under the composer for a moment. */
  slowDown: boolean;
  /** A lobby direct message found the other person gone; said under the composer for a moment. */
  notHere: boolean;
  /** People who left the lobby while in a conversation with you, by id, with their names. */
  left: Record<string, string>;
  /** What you said that the room hasn't confirmed yet, per channel, oldest first. */
  pending: Record<string, PendingMessage[]>;
  /** In a direct message with an agent: the last message it picked up, per channel (chat_seen). */
  seen: Record<string, number>;
  version: number;
}

const EMPTY: ChatState = {
  ready: false,
  me: "",
  channels: [],
  history: {},
  more: {},
  held: {},
  unread: 0,
  slowDown: false,
  notHere: false,
  left: {},
  pending: {},
  seen: {},
  version: 0,
};

/**
 * The office's chat, on its own socket. It is opened with the office shell, not
 * with the chat view, so a badge can appear while you are walking around.
 */
/** Who is typing in one conversation, by id: their name, and until when to show it. */
type Typists = ReadonlyMap<string, { name: string; until: number }>;
const NOBODY: Typists = new Map();

class ChatSocket {
  private ws: WebSocket | null = null;
  /** Who's typing where; kept apart from the state, so a keystroke elsewhere doesn't redraw every conversation. */
  private typists = new Map<string, Typists>();
  private typingListeners = new Set<() => void>();
  /** Where you last said you're typing, and when. */
  private typingIn: string | null = null;
  private typedAt = 0;
  private typingSweep?: ReturnType<typeof setTimeout>;
  /** Which chat: an office's id, or the lobby. */
  private place: string | null = null;
  private ticketFor: (() => Promise<RoomTicket>) | null = null;
  private stopped = true;
  /**
   * Bumped on every connect and disconnect. A ticket, socket or retry from an
   * earlier one checks it and does nothing: the office remounts on a language
   * switch, and the old socket's close used to open a second one beside the
   * new, so every message came twice.
   */
  private generation = 0;
  private attempts = 0;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  /** Fetching a ticket for the next socket. */
  private opening = false;
  /** Keeps the open socket honest, and the hints to reconnect early (lib/socketLife). */
  private lifeline?: Lifeline;
  private openTimer?: ReturnType<typeof setTimeout>;
  private steadyTimer?: ReturnType<typeof setTimeout>;
  private stopHints?: () => void;
  private queue: ChatClientMessage[] = [];

  private state: ChatState = EMPTY;
  private listeners = new Set<() => void>();
  /** The channel on screen, so its messages are marked read as they arrive. */
  private watching: string | null = null;
  /** Told about messages from others that land somewhere you are not looking. */
  private incoming = new Set<(message: ChatMessage) => void>();
  /** Conversations whose latest messages are on their way, so they're asked for once. */
  private asked = new Set<string>();
  /**
   * Conversations whose latest page has come from the server since connecting.
   * Holding some messages isn't the same: one that arrived live while it was
   * closed, or an empty one from before a dropped connection, still needs it.
   */
  private loaded = new Set<string>();
  /** Conversations to start over from what the server says (after a dropped connection), not merge into. */
  private fresh = new Set<string>();
  /** Searches waiting for their answer, by what was asked. */
  private searches = new Map<string, Array<(found: Found) => void>>();
  /** When each pending message last went out on an open socket, by its id. */
  private sentAt = new Map<string, number>();
  private sendCheck?: ReturnType<typeof setTimeout>;

  /** For the nudges over the floor: someone said something you have not seen. */
  onIncoming(listener: (message: ChatMessage) => void) {
    this.incoming.add(listener);
    return () => {
      this.incoming.delete(listener);
    };
  }

  /** Opens a place's chat: an office's (its id) or the lobby's ("lobby"). */
  connect(place: string, ticketFor: () => Promise<RoomTicket>) {
    if (this.place === place && !this.stopped) return;
    this.disconnect();
    this.place = place;
    this.ticketFor = ticketFor;
    this.stopped = false;
    this.attempts = 0;
    this.stopHints ??= onReconnectHint(() => this.hint());
    void this.open(this.generation);
  }

  disconnect() {
    this.stopped = true;
    this.generation++;
    // A ticket still being asked for belongs to the connection let go: it mustn't hold up the next one (open).
    this.opening = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.stopHints?.();
    this.stopHints = undefined;
    const ws = this.ws;
    this.release();
    ws?.close(1000, "left");
    this.place = null;
    this.ticketFor = null;
    this.queue = [];
    this.asked.clear();
    this.fresh.clear();
    this.sentAt.clear();
    clearTimeout(this.sendCheck);
    this.set(EMPTY);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;
  getServerSnapshot = () => EMPTY;

  /** What the chat view is showing; its messages count as read. */
  /** The channel on screen, if any. */
  get watched() {
    return this.watching;
  }

  watch(channel: string | null) {
    this.watching = channel;
    if (!channel) return;
    const seen = this.state.history[channel]?.at(-1)?.seq;
    // A lobby direct message (numbered below zero) is never stored, so there is nothing to mark read.
    if (seen && seen > 0) this.send({ t: "chat_read", channel, seq: seen });
    const channels = this.state.channels.map((one) => (one.id === channel ? { ...one, unread: 0, mentions: 0 } : one));
    this.set({ ...this.state, channels, unread: total(channels) });
  }

  /**
   * Says something; `replyTo` answers a message in the same conversation. It
   * shows at once, faded, and goes out now or as soon as the connection is
   * back; its id (`nonce`) lets the room's copy replace it, and stops it being
   * posted twice when it has to go again. `carriesOn`: agents it reaches
   * without naming them, as you're talking with them there (lib/agentTalk).
   */
  say(channel: string, body: string, files: ChatFile[] = [], mentions: string[] = [], replyTo?: number, carriesOn: string[] = []) {
    const answering: { replyTo?: number; quote?: { author: string; body: string } } =
      replyTo !== undefined && Number.isFinite(replyTo) && replyTo !== 0 ? { replyTo } : {};
    // A lobby direct message (below zero) was never stored: the room can only quote it from what this page has.
    const answered = replyTo !== undefined && replyTo < 0 ? this.state.history[channel]?.find((one) => one.seq === replyTo) : undefined;
    if (answered) answering.quote = { author: answered.author, body: answered.body.slice(0, REPLY_SNIPPET) };
    // The message itself tells the others you've stopped typing.
    if (this.typingIn === channel) {
      this.typingIn = null;
      this.typingChanged();
    }
    const pending: PendingMessage = {
      nonce: newNonce(),
      channel,
      body,
      at: Date.now(),
      ...(files.length ? { files } : {}),
      ...(mentions.length || carriesOn.length ? { mentions: [...new Set([...mentions, ...carriesOn])] } : {}),
      ...answering,
    };
    this.setPending(channel, [...(this.state.pending[channel] ?? []), pending]);
    this.dispatch(pending);
    // Where and what kind, never the words.
    track("message_sent", {
      kind: isDm(channel) ? "dm" : "channel",
      picture: files.some((file) => file.type.startsWith("image/")),
      voice: files.some((file) => file.duration !== undefined),
      file: files.some((file) => !file.type.startsWith("image/") && file.duration === undefined),
      mentions: mentions.length,
      carries_on: carriesOn.length > 0,
      reply: "replyTo" in answering,
      // Said from the small window over the floor rather than in Chat.
      on_floor: !!floorChatWith() && channel.includes(floorChatWith()!),
    });
  }

  /**
   * Whether your box here has words in it: "on" when it gets some, again now
   * and then while you keep typing, "off" when it's emptied. Sending clears
   * it for everyone without a word from us (they see the message arrive).
   */
  typing(channel: string, on: boolean) {
    const now = Date.now();
    if (on) {
      if (this.typingIn && this.typingIn !== channel) this.sayTyping(this.typingIn, false);
      if (this.typingIn === channel && now - this.typedAt < TYPING_EVERY_MS) return;
      this.typingIn = channel;
      this.typedAt = now;
      this.sayTyping(channel, true);
      this.typingChanged();
    } else if (this.typingIn === channel) {
      this.typingIn = null;
      this.sayTyping(channel, false);
      this.typingChanged();
    }
  }

  private sayTyping(channel: string, on: boolean) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: "chat_typing", channel, on }));
  }

  /** For React: who's typing in a conversation (useTyping). */
  subscribeTyping = (listener: () => void) => {
    this.typingListeners.add(listener);
    return () => this.typingListeners.delete(listener);
  };
  typistsIn = (channel: string): Typists => this.typists.get(channel) ?? NOBODY;

  /**
   * Everyone writing where you can read it, you included, each with the
   * conversation they're writing in (one, a direct message with you first):
   * the floor shows a bubble over them (GameScene).
   */
  typingAnywhere(): Map<string, string> {
    const now = Date.now();
    const where = new Map<string, string>();
    for (const [channel, typists] of this.typists) {
      for (const [userId, typist] of typists) {
        if (typist.until > now && (!where.has(userId) || isDm(channel))) where.set(userId, channel);
      }
    }
    if (this.typingIn && this.state.me && now - this.typedAt < TYPING_SHOWN_MS) where.set(this.state.me, this.typingIn);
    return where;
  }

  private setTypists(channel: string, next: Map<string, { name: string; until: number }>) {
    if (next.size) this.typists.set(channel, next);
    else this.typists.delete(channel);
    this.typingChanged();
  }

  /** Tells whoever shows typing, and sets the one timer for every conversation: each typist goes a moment after they stop saying so. */
  private typingChanged() {
    this.typingListeners.forEach((listener) => listener());
    clearTimeout(this.typingSweep);
    const theirs = [...this.typists.values()].flatMap((one) => [...one.values()].map((typist) => typist.until));
    const soonest = Math.min(...theirs, this.typingIn ? this.typedAt + TYPING_SHOWN_MS : Infinity);
    if (Number.isFinite(soonest)) this.typingSweep = setTimeout(() => this.sweepTypists(), Math.max(0, soonest - Date.now()) + 50);
  }

  private sweepTypists() {
    const now = Date.now();
    let changed = false;
    for (const [channel, typists] of [...this.typists]) {
      const left = new Map([...typists].filter(([, typist]) => typist.until > now));
      if (left.size === typists.size) continue;
      if (left.size) this.typists.set(channel, left);
      else this.typists.delete(channel);
      changed = true;
    }
    // Yours, left with words in the box and not a key since: the others' copy has gone by now too.
    if (this.typingIn && now - this.typedAt >= TYPING_SHOWN_MS) {
      this.typingIn = null;
      changed = true;
    }
    if (changed) this.typingChanged();
  }

  /** A message that wasn't sent, tried again. */
  resend(channel: string, nonce: string) {
    const list = this.state.pending[channel] ?? [];
    const pending = list.find((one) => one.nonce === nonce);
    if (!pending) return;
    const again = { ...pending, failed: undefined };
    this.setPending(channel, list.map((one) => (one === pending ? again : one)));
    this.dispatch(again);
  }

  /** A message that wasn't sent, let go of. */
  discard(channel: string, nonce: string) {
    this.sentAt.delete(nonce);
    this.setPending(channel, (this.state.pending[channel] ?? []).filter((one) => one.nonce !== nonce));
  }

  /** Sends a pending message if the socket is open; otherwise it goes when the room is back (chat_ready). */
  private dispatch(pending: PendingMessage) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const { channel, body, files, mentions, replyTo, quote, nonce } = pending;
    this.ws.send(
      JSON.stringify({
        t: "chat_send",
        channel,
        body,
        nonce,
        ...(files ? { files } : {}),
        ...(mentions ? { mentions } : {}),
        ...(replyTo !== undefined ? { replyTo } : {}),
        ...(quote ? { quote } : {}),
      } satisfies ChatClientMessage),
    );
    this.sentAt.set(nonce, Date.now());
    this.checkSends();
  }

  /** Marks what went out a while ago with no word back as not sent, and has the socket checked: it may be dead. */
  private checkSends() {
    clearTimeout(this.sendCheck);
    if (!this.sentAt.size) return;
    const now = Date.now();
    const late = [...this.sentAt].filter(([, at]) => now - at >= SEND_WITHIN_MS).map(([nonce]) => nonce);
    if (late.length) {
      late.forEach((nonce) => this.sentAt.delete(nonce));
      this.markFailed(new Set(late), "timeout");
      this.lifeline?.probe();
    }
    if (!this.sentAt.size) return;
    const soonest = Math.min(...this.sentAt.values());
    this.sendCheck = setTimeout(() => this.checkSends(), Math.max(0, soonest + SEND_WITHIN_MS - Date.now()) + 50);
  }

  private markFailed(nonces: Set<string>, why: "error" | "timeout") {
    const pending: Record<string, PendingMessage[]> = {};
    for (const [channel, list] of Object.entries(this.state.pending)) {
      pending[channel] = list.map((one) => (nonces.has(one.nonce) ? { ...one, failed: why } : one));
    }
    this.set({ ...this.state, pending });
  }

  /** The room's own copies of these came: the ones shown while they were on their way go. */
  private confirmed(channel: string, messages: ChatMessage[]): PendingMessage[] | undefined {
    const list = this.state.pending[channel];
    if (!list?.length) return list;
    const nonces = new Set(messages.flatMap((one) => (one.nonce ? [one.nonce] : [])));
    if (!nonces.size) return list;
    nonces.forEach((nonce) => this.sentAt.delete(nonce));
    return list.filter((one) => !nonces.has(one.nonce));
  }

  private setPending(channel: string, list: PendingMessage[]) {
    const pending = { ...this.state.pending };
    if (list.length) pending[channel] = list;
    else delete pending[channel];
    this.set({ ...this.state, pending });
  }

  /** Words in the office's channels and your direct messages, newest first; `held` when the plan keeps it to recent days. */
  search(q: string): Promise<Found> {
    const words = q.trim();
    if (words.length < 2) return Promise.resolve({ messages: [] });
    return new Promise((resolve) => {
      const waiting = this.searches.get(words) ?? [];
      waiting.push(resolve);
      this.searches.set(words, waiting);
      if (waiting.length === 1) this.send({ t: "chat_search", q: words });
      // Nothing back (gone offline): an empty answer rather than a spinner forever.
      setTimeout(() => this.answer(words, { messages: [] }), 8000);
    });
  }

  /** Loads a conversation back to one message, so a search result opens where it was said. */
  reach(channel: string, seq: number) {
    if (this.state.history[channel]?.some((one) => one.seq <= seq)) return;
    const first = this.state.history[channel]?.[0]?.seq;
    this.send({ t: "chat_history", channel, to: seq, ...(first ? { before: first } : {}) });
  }

  private answer(q: string, found: Found) {
    const waiting = this.searches.get(q);
    if (!waiting) return;
    this.searches.delete(q);
    waiting.forEach((resolve) => resolve(found));
  }

  /**
   * A conversation's latest messages, if we don't have them and haven't asked:
   * when it's opened, when the pointer rests on it in the list, and for the
   * one Chat will open, as soon as the chat connects, so it's there already.
   */
  warm(channel: string) {
    if (!this.state.ready || this.loaded.has(channel) || this.asked.has(channel)) return;
    this.asked.add(channel);
    this.send({ t: "chat_history", channel });
  }

  older(channel: string) {
    const first = this.state.history[channel]?.[0]?.seq;
    this.send({ t: "chat_history", channel, ...(first ? { before: first } : {}) });
  }

  /** A reaction, or taken back. A lobby direct message (below zero) was never stored, so it says which conversation it is in. */
  react(seq: number, emoji: string, on: boolean, channel: string) {
    if (on) track("reaction_added", { kind: isDm(channel) ? "dm" : "channel" });
    this.send({ t: "chat_react", seq, emoji, on, ...(seq < 0 ? { channel } : {}) });
  }

  /**
   * Change or unsend something you said. A lobby direct message (below zero)
   * was never stored, so it says which conversation it is in.
   */
  edit(seq: number, body: string, channel: string, mentions: string[] = []) {
    track("message_edited");
    this.send({ t: "chat_edit", seq, body, ...(seq < 0 ? { channel } : {}), ...(mentions.length ? { mentions } : {}) });
  }

  remove(seq: number, channel: string) {
    track("message_deleted");
    this.send({ t: "chat_delete", seq, ...(seq < 0 ? { channel } : {}) });
  }

  makeChannel(name: string) {
    track("channel_created");
    this.send({ t: "chat_channel", name });
  }

  /** You've just asked someone to talk: its card goes in your direct messages with them. */
  askedToTalk(userId: string) {
    this.send({ t: "chat_talk", userId });
  }

  /** Opens (or finds) the direct message with someone, and returns its id. */
  openDm(userId: string): string {
    this.send({ t: "chat_dm", userId });
    return dmChannelId(this.state.me, userId);
  }

  private send(message: ChatClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
    else this.queue.push(message);
  }

  private async open(generation: number) {
    const current = () => !this.stopped && generation === this.generation;
    if (!current() || !this.ticketFor || this.opening) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    let url: string;
    let ticket: string;
    this.opening = true;
    try {
      const minted = await this.ticketFor();
      url = minted.url;
      ticket = minted.ticket;
    } catch {
      if (generation === this.generation) this.opening = false;
      return this.retry(generation);
    }
    // Only this connection's flag: an older one's ticket arriving late leaves the current one's alone.
    if (generation === this.generation) this.opening = false;
    if (!current()) return;

    const socket = new WebSocket(`${url}?ticket=${encodeURIComponent(ticket)}`);
    this.ws = socket;
    // Still opening after a while (a connection that will never answer): tried again.
    this.openTimer = setTimeout(() => socket.readyState === WebSocket.CONNECTING && this.drop(socket, generation), OPEN_WITHIN_MS);

    socket.onopen = () => {
      if (this.ws !== socket) return;
      clearTimeout(this.openTimer);
      // The backoff starts over only once it has held.
      this.steadyTimer = setTimeout(() => (this.attempts = 0), STEADY_AFTER_MS);
      this.lifeline = new Lifeline(socket, () => this.drop(socket, generation));
      for (const message of this.queue.splice(0)) socket.send(JSON.stringify(message));
    };
    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      this.lifeline?.heard();
      if (event.data === HEARTBEAT_PONG) return;
      this.handle(JSON.parse(event.data as string) as ChatServerMessage);
    };
    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.release();
      this.retry(generation);
    };
    socket.onerror = () => socket.close();
  }

  private retry(generation: number) {
    if (this.stopped || generation !== this.generation) return;
    const wait = retryDelay(this.attempts++);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.open(generation), wait);
  }

  /** A socket that stopped answering, or never opened: let go of at once, and another opened. */
  private drop(socket: WebSocket, generation: number) {
    if (this.ws !== socket) return;
    this.release();
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close(1000, "unresponsive");
    } catch {
      // Already gone.
    }
    this.retry(generation);
  }

  /** The network or the tab came back: check the socket now, or open one now instead of waiting out the backoff. */
  private hint() {
    if (this.stopped || this.opening) return;
    const socket = this.ws;
    if (socket?.readyState === WebSocket.OPEN) return this.lifeline?.probe();
    if (socket?.readyState === WebSocket.CONNECTING) return;
    if (this.reconnectTimer) void this.open(this.generation);
  }

  private release() {
    this.ws = null;
    this.lifeline?.stop();
    this.lifeline = undefined;
    clearTimeout(this.openTimer);
    clearTimeout(this.steadyTimer);
  }

  private handle(message: ChatServerMessage) {
    switch (message.t) {
      case "chat_ready": {
        // Coming back after a dropped connection: the lobby's direct messages live only here, so they stay.
        const kept = this.state.channels.filter((one) => one.kind === "dm" && !message.channels.some((other) => other.id === one.id));
        const channels = withGeneral([...message.channels, ...kept]);
        // What was said while we were away isn't in what we hold: the open conversation is
        // read again from the server, the rest when they're next opened. (A lobby direct
        // message, numbered below zero, was never stored, so it stays as it is.)
        this.asked.clear();
        this.loaded.clear();
        const history: Record<string, ChatMessage[]> = {};
        for (const [id, messages] of Object.entries(this.state.history)) {
          // A lobby direct message's (numbered below zero) were never stored: what's here is all there is.
          if (messages.length && messages.every((one) => one.seq < 0)) {
            history[id] = messages;
            this.loaded.add(id);
          } else if (id === this.watching) {
            // Kept on screen until the server's version replaces it.
            this.fresh.add(id);
            history[id] = messages;
          }
        }
        this.set({ ...this.state, ready: true, me: message.me, channels, history, unread: total(channels) });
        if (this.watching && this.fresh.has(this.watching)) {
          this.asked.add(this.watching);
          this.send({ t: "chat_history", channel: this.watching });
        }
        if (this.place) this.warm(lastConversation(this.place) ?? GENERAL_CHANNEL);
        // What was on its way when the connection dropped goes again; the room posts each once.
        const again = Object.values(this.state.pending)
          .flat()
          .filter((one) => one.failed !== "error");
        if (again.some((one) => one.failed)) {
          const pending: Record<string, PendingMessage[]> = {};
          for (const [channel, list] of Object.entries(this.state.pending)) {
            pending[channel] = list.map((one) => (one.failed === "timeout" ? { ...one, failed: undefined } : one));
          }
          this.set({ ...this.state, pending });
        }
        again.forEach((one) => this.dispatch({ ...one, failed: undefined }));
        break;
      }
      case "chat_new": {
        const { channel } = message.message;
        // Their message is here, so they've stopped typing it.
        if (this.typists.get(channel)?.has(message.message.author)) {
          const left = new Map(this.typists.get(channel));
          left.delete(message.message.author);
          this.setTypists(channel, left);
        }
        if (this.state.history[channel]?.some((one) => one.seq === message.message.seq)) {
          // Ours, sent again after a dropped connection, and already here: only what was shown for it goes.
          const left = this.confirmed(channel, [message.message]);
          if (left && left !== this.state.pending[channel]) this.setPending(channel, left);
          break;
        }
        // On screen only counts while the tab is: a message that lands while you're
        // in another window waits as unread, and is marked read when you come back.
        const seen = this.watching === channel && document.visibilityState === "visible";
        // The main meeting's card is the floor's news, not a message: it counts as nobody's unread.
        const mine = message.message.author === this.state.me || !!message.message.meeting;
        const forMe = !mine && !seen && !!message.message.mentions?.includes(this.state.me);
        const history = [...(this.state.history[channel] ?? []), message.message];
        const channels = withGeneral(
          this.state.channels.some((one) => one.id === channel)
            ? this.state.channels.map((one) =>
                one.id === channel
                  ? {
                      ...one,
                      unread: seen || mine ? 0 : one.unread + 1,
                      mentions: seen || mine ? 0 : (one.mentions ?? 0) + (forMe ? 1 : 0),
                      ...(message.message.meeting
                        ? {}
                        : {
                            lastAt: message.message.at,
                            lastBy: message.message.authorName,
                            lastBody: plainMessage(message.message.body) || (message.message.files?.some(isVoice) ? "🎤" : message.message.files?.length ? "📎" : ""),
                          }),
                    }
                  : one,
              )
            : [
                ...this.state.channels,
                {
                  id: channel,
                  kind: channel.startsWith("dm:") ? "dm" : "channel",
                  name: channel.startsWith("dm:") ? message.message.authorName : channel,
                  unread: seen ? 0 : 1,
                  mentions: forMe ? 1 : 0,
                  lastAt: message.message.at,
                  lastBy: message.message.authorName,
                  lastBody: plainMessage(message.message.body) || (message.message.files?.length ? "📎" : ""),
                } satisfies ChannelSummary,
              ],
        );
        const pending = { ...this.state.pending };
        const left = mine ? this.confirmed(channel, [message.message]) : undefined;
        if (left?.length) pending[channel] = left;
        else if (left) delete pending[channel];
        this.set({
          ...this.state,
          channels,
          unread: total(channels),
          history: { ...this.state.history, [channel]: history },
          pending,
        });
        if (seen && message.message.seq > 0 && !message.message.meeting) this.send({ t: "chat_read", channel, seq: message.message.seq });
        // An ask to talk's card stays quiet: the ask itself is already on the floor, with its own sound.
        else if (!mine && !message.message.talk) {
          // A sound only for what's yours, the same as the rail's count: a busy channel stays quiet.
          if (isDm(channel) || forMe) playSound("message");
          this.incoming.forEach((listener) => listener(message.message));
        }
        break;
      }
      case "chat_page": {
        this.asked.delete(message.channel);
        this.loaded.add(message.channel);
        const known = this.fresh.delete(message.channel) ? [] : (this.state.history[message.channel] ?? []);
        const seqs = new Set(known.map((one) => one.seq));
        // In the order said: by number, stored ones counting up; a lobby direct message's (below zero, counting down
        // as they come) by when.
        const merged = [...message.messages.filter((one) => !seqs.has(one.seq)), ...known].sort((a, b) =>
          a.seq < 0 && b.seq < 0 ? a.at - b.at || b.seq - a.seq : a.seq - b.seq,
        );
        const pending = { ...this.state.pending };
        const left = this.confirmed(message.channel, message.messages);
        if (left?.length) pending[message.channel] = left;
        else if (left) delete pending[message.channel];
        this.set({
          ...this.state,
          history: { ...this.state.history, [message.channel]: merged },
          more: { ...this.state.more, [message.channel]: message.more },
          held: { ...this.state.held, [message.channel]: message.held ?? 0 },
          pending,
          ...(message.seen ? { seen: { ...this.state.seen, [message.channel]: Math.max(this.state.seen[message.channel] ?? 0, message.seen.seq) } } : {}),
        });
        // Read on screen as it came: the newest stored one is marked read, so the unread doesn't come back next time.
        if (this.watching === message.channel && document.visibilityState === "visible") {
          const newest = merged.findLast((one) => one.seq > 0)?.seq;
          if (newest) this.send({ t: "chat_read", channel: message.channel, seq: newest });
        }
        break;
      }
      case "chat_reacted": {
        const history = (this.state.history[message.channel] ?? []).map((one) => {
          if (one.seq !== message.seq) return one;
          const people = new Set(one.reactions?.[message.emoji] ?? []);
          if (message.on) people.add(message.by);
          else people.delete(message.by);
          const reactions = { ...one.reactions, [message.emoji]: [...people] };
          if (!people.size) delete reactions[message.emoji];
          return { ...one, reactions };
        });
        this.set({ ...this.state, history: { ...this.state.history, [message.channel]: history } });
        break;
      }
      case "chat_meeting": {
        const history = (this.state.history[message.channel] ?? []).map((one) =>
          one.seq === message.seq ? { ...one, meeting: message.meeting } : one,
        );
        this.set({ ...this.state, history: { ...this.state.history, [message.channel]: history } });
        break;
      }
      case "chat_card": {
        const history = (this.state.history[message.channel] ?? []).map((one) => (one.seq === message.seq ? { ...one, card: message.card } : one));
        this.set({ ...this.state, history: { ...this.state.history, [message.channel]: history } });
        break;
      }
      case "chat_edited":
      case "chat_deleted": {
        // The server checked a stored message's author; a passing one it can't, so its author must be who changed it.
        const history = (this.state.history[message.channel] ?? []).flatMap((one) => {
          // A reply to it shows the change too: the new words, or that it's gone.
          const answers = one.reply?.seq === message.seq && message.seq > 0;
          const reply = !answers
            ? one.reply
            : message.t === "chat_deleted"
              ? { seq: message.seq, gone: true as const }
              : { ...one.reply!, body: message.body.slice(0, REPLY_SNIPPET) };
          const kept = reply === one.reply ? one : { ...one, reply };
          return one.seq !== message.seq || (one.seq < 0 && one.author !== message.by)
            ? [kept]
            : message.t === "chat_deleted"
              ? []
              : [{ ...kept, body: message.body, edited: message.edited, mentions: message.mentions }];
        });
        this.set({ ...this.state, history: { ...this.state.history, [message.channel]: history } });
        break;
      }
      case "chat_gone": {
        // Someone left the lobby: the conversation with them, never stored, goes too.
        const gone = (id: string) => id.startsWith("dm:") && id.slice(3).split("~").includes(message.userId);
        const ended = this.state.channels.find((one) => gone(one.id));
        const channels = this.state.channels.filter((one) => !gone(one.id));
        const history = Object.fromEntries(Object.entries(this.state.history).filter(([id]) => !gone(id)));
        const left = ended ? { ...this.state.left, [message.userId]: ended.name } : this.state.left;
        this.set({ ...this.state, channels, history, left, unread: total(channels) });
        break;
      }
      case "chat_channel": {
        const channels = withGeneral(
          this.state.channels.some((one) => one.id === message.channel.id)
            ? this.state.channels.map((one) => (one.id === message.channel.id ? message.channel : one))
            : [...this.state.channels, message.channel],
        );
        this.set({ ...this.state, channels, unread: total(channels) });
        break;
      }
      case "chat_typing": {
        const typists = new Map(this.typists.get(message.channel));
        if (message.on) typists.set(message.userId, { name: message.name, until: Date.now() + TYPING_SHOWN_MS });
        else if (!typists.delete(message.userId)) break;
        this.setTypists(message.channel, typists);
        break;
      }
      case "chat_seen": {
        if ((this.state.seen[message.channel] ?? 0) >= message.seq) break;
        this.set({ ...this.state, seen: { ...this.state.seen, [message.channel]: message.seq } });
        break;
      }
      case "chat_found":
        // Whether search finds things, and whether Free's 90 days kept some back; never the words.
        track("chat_searched", { results: message.messages.length, held: !!message.held });
        if (message.held) track("plan_limit_seen", { limit: "chat_search" });
        this.answer(message.q, { messages: message.messages, ...(message.held ? { held: message.held } : {}) });
        break;
      case "help_changed":
        help.changed(message.news);
        break;
      case "seat_wait":
        seatWaitChanged(message.joined ? { joined: message.joined } : {});
        break;
      case "chat_error":
        if (message.nonce) {
          this.sentAt.delete(message.nonce);
          this.markFailed(new Set([message.nonce]), "error");
        }
        if (message.code === "slow_down") {
          this.set({ ...this.state, slowDown: true });
          setTimeout(() => this.set({ ...this.state, slowDown: false }), 4000);
        }
        if (message.code === "not_here") {
          this.set({ ...this.state, notHere: true });
          setTimeout(() => this.set({ ...this.state, notHere: false }), 4000);
        }
        break;
    }
  }

  private set(state: ChatState) {
    this.state = { ...state, version: this.state.version + 1 };
    for (const listener of this.listeners) listener();
  }
}

/** An id for a message from this app: random, and unique enough to tell two of yours apart forever. */
function newNonce(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** #general is there from the first day, whether or not anyone has used it. */
function withGeneral(channels: ChannelSummary[]): ChannelSummary[] {
  const has = channels.some((one) => one.id === GENERAL_CHANNEL);
  const all = has
    ? channels
    : [{ id: GENERAL_CHANNEL, kind: "channel" as const, name: GENERAL_CHANNEL, unread: 0 }, ...channels];
  // Channels first, in the order they were made; direct messages after, newest first.
  return [
    ...all.filter((one) => one.kind === "channel"),
    ...all.filter((one) => one.kind === "dm").sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)),
  ];
}

/**
 * What the rail counts, the way Slack does: every unread direct message, and in
 * a channel only what mentions you. A channel that's merely busy is bold in the
 * list, not a number that never goes away.
 */
const total = (channels: ChannelSummary[]) =>
  channels.reduce((sum, one) => sum + (one.kind === "dm" ? one.unread : (one.mentions ?? 0)), 0);

export const chat = new ChatSocket();

// Back in the tab: what arrived in the open conversation meanwhile is read now.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") chat.watch(chat.watched);
  });
}
