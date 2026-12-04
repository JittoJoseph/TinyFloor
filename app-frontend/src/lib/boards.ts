"use client";

import { callBoard, type BoardDoc } from "shared-protocol/board";
import type { ServerMessage } from "shared-protocol/messages";
import type { RoomSocket } from "./RoomSocket";
import { begin, end, peak } from "./usage";

/**
 * The floor's side of the whiteboards (app-frontend board/): which one is
 * open, who is at each, and tickets to them, asked of the room. A board is its
 * own connection to its own object on the realtime host; the room only says
 * who may open it and tells the floor who is at it.
 */

export interface BoardsSnapshot {
  /** The board open on this screen, if any. */
  open: BoardDoc | null;
  /** Who is at each board, by id. */
  people: Partial<Record<BoardDoc, string[]>>;
}

const TICKET_WITHIN_MS = 8000;
const EMPTY: BoardsSnapshot = { open: null, people: {} };

let socket: RoomSocket | null = null;
/** You, as the room knows you: a call's board is named for the two people on it. */
let selfId: string | null = null;
let snapshot: BoardsSnapshot = EMPTY;
const listeners = new Set<() => void>();
const waiting = new Map<BoardDoc, ((answer: { ticket: string | null; path?: string }) => void)[]>();

const set = (next: Partial<BoardsSnapshot>) => {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((listener) => listener());
};

export const boards = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => snapshot,
  getServerSnapshot: () => EMPTY,

  attach(ws: RoomSocket) {
    socket = ws;
  },

  detach() {
    end("board");
    socket = null;
    for (const answers of waiting.values()) answers.forEach((answer) => answer({ ticket: null }));
    waiting.clear();
    set({ open: null, people: {} });
  },

  open(doc: BoardDoc) {
    if (snapshot.open === doc) return;
    // How a board gets used, told as it's closed (usage.ts): whose it is, how long, and with how many at it.
    const others = this.othersAt(doc).length;
    begin("board", { kind: doc === "office" ? "office" : doc.startsWith("meeting-") ? "meeting" : "call", others_there: others, most_people: others + 1 });
    set({ open: doc });
  },

  close() {
    end("board");
    if (snapshot.open) set({ open: null });
  },

  handleMessage(message: Extract<ServerMessage, { t: "board_ticket" | "boards" }>) {
    if (message.t === "boards") {
      if (snapshot.open) peak("board", "most_people", message.people[snapshot.open]?.length ?? 0);
      return set({ people: message.people });
    }
    const answers = waiting.get(message.doc) ?? [];
    waiting.delete(message.doc);
    answers.forEach((answer) => answer(message));
  },

  welcomed(people: Partial<Record<BoardDoc, string[]>> | undefined, self: string) {
    selfId = self;
    set({ people: people ?? {} });
  },

  /** The board of the meeting you're in, or of your call with one other person; null when you're in neither. */
  forCall({ meeting, peers }: { meeting: string | null; peers: readonly { id: string }[] }): BoardDoc | null {
    if (meeting) return `meeting-${meeting}`;
    if (peers.length === 1 && selfId) return callBoard(selfId, peers[0].id);
    return null;
  },

  /** What this browser files its copy of a board under: the room and the board. */
  cacheKey(doc: BoardDoc): string | null {
    const url = socket?.roomUrl;
    // Not the demo office's: its boards are wiped once nobody is at one, and which copy of it you walk into
    // changes, so a copy kept here would only show drawings that are gone, for a moment, before they vanish.
    if (!url || /\/lobby(?:[?#]|$)/.test(url)) return null;
    return `${url}#${doc}`;
  },

  /** Whoever else is at a board now. */
  othersAt(doc: BoardDoc): string[] {
    return (snapshot.people[doc] ?? []).filter((id) => id !== selfId);
  },

  /**
   * Where to connect to a board, with a ticket the room has just given: asked
   * again for every connection, since a ticket lasts a minute. Null when the
   * board isn't yours to open; throws when the room didn't answer.
   */
  async connectTo(doc: BoardDoc): Promise<string | null> {
    const ws = socket;
    if (!ws?.origin) throw new Error("Not on a floor");
    const answer = await new Promise<{ ticket: string | null; path?: string }>((resolve, reject) => {
      const answered = (value: { ticket: string | null; path?: string }) => {
        clearTimeout(timer);
        resolve(value);
      };
      // Not answered in time: given up on, and not waited for any more (a late answer finds nobody).
      const timer = setTimeout(() => {
        const list = (waiting.get(doc) ?? []).filter((one) => one !== answered);
        if (list.length) waiting.set(doc, list);
        else waiting.delete(doc);
        reject(new Error("The room didn't answer"));
      }, TICKET_WITHIN_MS);
      waiting.set(doc, [...(waiting.get(doc) ?? []), answered]);
      ws.send({ t: "board_ticket", doc });
    });
    if (!answer.ticket || !answer.path) return null;
    return `${ws.origin.replace(/^http/, "ws")}${answer.path}?ticket=${encodeURIComponent(answer.ticket)}`;
  },
};
