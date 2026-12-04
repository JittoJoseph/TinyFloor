"use client";

import { useSyncExternalStore } from "react";
import type { HelpNews } from "shared-protocol/chat";
import { api, ApiError, type HelpContext, type HelpTicket, type HelpTicketView } from "web-shared/lib/api";
import { analyticsConfigured, track, withPostHog } from "web-shared/lib/analytics";
import { playSound } from "@/lib/sounds";

/** Read again when you come back to the tab, but not more often than this. */
const FRESH_MS = 60_000;

export { SUPPORT_CHANNEL } from "shared-protocol/chat";

interface HelpState {
  /** The conversation is open, in its own panel. */
  shown: boolean;
  /** The open ticket where you are, if there is one. */
  ticket: HelpTicket | null;
  /** The ticket on screen; it stays, closed, if the team closes it while it's open. */
  view: HelpTicketView | null;
}

const EMPTY: HelpState = { shown: false, ticket: null, view: null };

/**
 * The conversation with the TinyFloor team where you are (a ticket, to the
 * API). It has a panel of its own, apart from the office's Chat, so it's
 * plain that only what's written there reaches the team: the rail's help
 * button opens it, and the first message starts it. The office's chat socket says when the team has
 * written, so its count turns up at once and, with news, the app can say so;
 * it's also read now and then, in case a word was missed while the socket was
 * down.
 */
class Help {
  private state: HelpState = EMPTY;
  private listeners = new Set<() => void>();
  /** The office whose ticket this is; undefined in the demo office. */
  private office: string | undefined;
  private readAt = 0;
  private hearers = new Set<(news: HelpNews) => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;
  getServerSnapshot = () => EMPTY;

  /** Walked into a place: its ticket, from the start. */
  attach(office: string | undefined) {
    this.office = office;
    this.readAt = 0;
    this.set(EMPTY);
    void this.refresh(true);
  }

  /** Is a ticket open here, and is anything in it new? Skipped if asked a moment ago. */
  async refresh(force = false) {
    if (!force && Date.now() - this.readAt < FRESH_MS) return;
    this.readAt = Date.now();
    const office = this.office;
    try {
      const { ticket } = await api.helpOpen(office);
      if (office !== this.office) return;
      // The one on screen is read as it's shown, whatever this says.
      this.set({ ticket: ticket && ticket.id === this.state.view?.id ? { ...ticket, unread: 0 } : ticket });
    } catch {
      // Nothing to show is fine: writing to the team still works.
    }
  }

  /**
   * The office's chat says the ticket changed (the team wrote, or closed it):
   * read it now, and pass on what the team said, with the sound a direct
   * message makes unless the conversation is already on screen.
   */
  changed(news?: HelpNews) {
    void this.refresh(true);
    if (this.state.view) void this.load(this.state.view.id);
    if (!news) return;
    if (!this.state.shown) playSound("message");
    for (const hear of this.hearers) hear(news);
  }

  /** Told when the team writes, for a notification (DesktopAlerts). */
  onNews(hear: (news: HelpNews) => void) {
    this.hearers.add(hear);
    return () => void this.hearers.delete(hear);
  }

  /** The rail's help button, a menu, or a notification: the conversation, in its panel. */
  open(from: "rail" | "office_menu" | "you_menu" | "apps" | "chat" | "notification" | "other" = "other") {
    if (!this.state.shown) track("help_opened", { from, ticket_open: !!this.state.ticket, unread: this.state.ticket?.unread ?? 0 });
    this.set({ shown: true });
  }

  toggle(from: Parameters<Help["open"]>[0] = "other") {
    if (this.state.shown) this.close();
    else this.open(from);
  }

  /** Something for the team: added to the open ticket, or the start of one (which notes where it came from). */
  async say(body: string) {
    const first = !this.state.ticket;
    const { id } = await api.sayToHelp({ body, ...(this.office ? { office: this.office } : {}), ...(first ? await context() : {}) });
    track("help_message_sent", { first });
    this.set({ ticket: { id, unread: 0 } });
    if (this.state.view) await this.load(id);
  }

  /** The ticket on screen, read again (which reads it). False when it isn't there for you. */
  async load(id: string): Promise<boolean> {
    try {
      const view = await api.helpTicket(id);
      this.set({ view, ticket: this.state.ticket?.id === id ? { ...this.state.ticket, unread: 0 } : this.state.ticket });
      return true;
    } catch (error) {
      // A dropped connection just waits for the next look.
      return !(error instanceof ApiError && error.status === 404);
    }
  }

  /** Put away: a ticket that was closed meanwhile goes with it. */
  close() {
    this.set({ shown: false, view: null });
  }

  private set(next: Partial<HelpState>) {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
}

export const help = new Help();

export function useHelp(): HelpState {
  return useSyncExternalStore(help.subscribe, help.getSnapshot, help.getServerSnapshot);
}

/** Where it was written from, so the team can look into it without asking. */
async function context(): Promise<HelpContext> {
  return {
    page: window.location.pathname,
    locale: document.documentElement.lang,
    screen: `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`,
    replay: await replayLink(),
  };
}

/** This moment in PostHog's recording, if it's recording, so the team can watch what happened. */
function replayLink(): Promise<string | null> {
  if (!analyticsConfigured) return Promise.resolve(null);
  return new Promise((resolve) => {
    const late = setTimeout(() => resolve(null), 1000);
    withPostHog((posthog) => {
      clearTimeout(late);
      try {
        resolve(posthog.get_session_replay_url({ withTimestamp: true, timestampLookBack: 60 }) || null);
      } catch {
        resolve(null);
      }
    });
  });
}
