"use client";

import { useSyncExternalStore } from "react";
import { track } from "web-shared/lib/analytics";
import { help } from "@/lib/help";

/**
 * What's new, picked by hand: the few changes someone in an office would want
 * to hear about, newest first, each with a picture and, where it has one, its
 * changelog page. The changelog keeps everything; this keeps four or five, and
 * an older one drops off as a new one comes in. Words are in messages
 * (whatsNew.items.<id>), pictures in public/whats-new (720 by 450, from the
 * site's screens).
 *
 * Keep it newest first: the first one's date is what "seen" records. One that
 * `opens` comes up by itself, once, beside the rail button, for whoever it's
 * for (`admins`) and was in the office before it went out: someone who joined
 * after never knew it any other way, so it isn't news to them.
 */
/** Each one's words are whatsNew.items.<id> in messages. */
export type WhatsNewId = "arrange" | "meetings" | "photo" | "boards" | "floorChat";

export interface WhatsNewItem {
  id: WhatsNewId;
  /** The day it went live, YYYY-MM-DD. */
  date: string;
  /** public/whats-new/<image>.webp */
  image: string;
  /** Its changelog page's slug, if it has one. */
  changelog?: string;
  /** Only for an office's admins: what only they can use. */
  admins?: boolean;
  /** Comes up by itself, once. Kept for the few worth a person's attention. */
  opens?: boolean;
  /** A way straight to it, its words in messages (whatsNew.actions.<action>). */
  action?: "arrange";
}

export const WHATS_NEW: WhatsNewItem[] = [
  { id: "arrange", date: "2026-12-17", image: "arrange", changelog: "office-editor", admins: true, opens: true, action: "arrange" },
  { id: "meetings", date: "2026-12-17", image: "meetings" },
  { id: "photo", date: "2026-12-17", image: "photo" },
  { id: "boards", date: "2026-12-03", image: "board", changelog: "shared-boards" },
  { id: "floorChat", date: "2026-12-03", image: "floor-chat", changelog: "floor-chat" },
];

/** The day a change went live, as a moment (its start, in UTC), to write it in the reader's language. */
export const dayOf = (item: WhatsNewItem) => Date.parse(`${item.date}T00:00:00Z`);

/** What there is for you: an office's admin sees all of it, a member what isn't only for admins. */
export const itemsFor = (admin: boolean) => WHATS_NEW.filter((item) => admin || !item.admins);

/**
 * What you've seen is one date per person, in this browser: the newest
 * change's, set when the panel opens (from the rail or by itself). Anything
 * dated after it is news; nothing else is. Days compare as YYYY-MM-DD text.
 */
const key = (user: string) => `tf:whats-new:${user}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function seenUpTo(user: string): string {
  try {
    const day = localStorage.getItem(key(user)) ?? "";
    return DAY.test(day) ? day : "";
  } catch {
    return "";
  }
}

function markSeen(user: string) {
  try {
    localStorage.setItem(key(user), WHATS_NEW[0].date);
  } catch {
    // Private mode: it may come up again next time, which does no harm.
  }
}

/** News to you: after what you've seen, and after you joined (what was there when you came isn't new to you). */
function newerThan(user: string, joinedAt: number) {
  const joined = joinedAt ? new Date(joinedAt).toISOString().slice(0, 10) : "";
  const seen = seenUpTo(user);
  return (item: WhatsNewItem) => item.date > (seen > joined ? seen : joined);
}

interface State {
  /** Open, and how: from the rail, or by itself for one change. */
  shown: null | { from: "rail" } | { from: "auto"; id: WhatsNewId };
}

/**
 * The panel's state, shared by the rail button that opens it, the panel, and
 * the floor that opens it by itself. It sits where Help does, so one closes
 * the other.
 */
class WhatsNew {
  private state: State = { shown: null };
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = () => this.state;
  getServerSnapshot = () => this.state;

  private set(next: Partial<State>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener());
  }

  /** Opened from the rail: everything here is seen. */
  open(user: string) {
    help.close();
    markSeen(user);
    this.set({ shown: { from: "rail" } });
    track("whats_new_opened", { from: "rail" });
  }

  toggle(user: string) {
    if (this.state.shown) this.close();
    else this.open(user);
  }

  /** One change, by itself, once. */
  announce(user: string, id: WhatsNewId) {
    help.close();
    // Seen, as much as opening it would: it won't come up again, and the rail's dot goes too.
    markSeen(user);
    this.set({ shown: { from: "auto", id } });
    track("whats_new_opened", { from: "auto", item: id });
  }

  close() {
    const shown = this.state.shown;
    if (!shown) return;
    this.set({ shown: null });
    track("whats_new_closed", { from: shown.from, ...(shown.from === "auto" ? { item: shown.id } : {}) });
  }

  /** Anything that's news to you: the rail's dot. */
  unseen(user: string, items: WhatsNewItem[], joinedAt: number) {
    return items.some(newerThan(user, joinedAt));
  }

  /** The newest change that comes up by itself, if it's news to you. */
  due(user: string, items: WhatsNewItem[], joinedAt: number): WhatsNewItem | null {
    return items.find((item) => item.opens && newerThan(user, joinedAt)(item)) ?? null;
  }
}

export const whatsNew = new WhatsNew();

export function useWhatsNew(): State {
  return useSyncExternalStore(whatsNew.subscribe, whatsNew.getSnapshot, whatsNew.getServerSnapshot);
}
