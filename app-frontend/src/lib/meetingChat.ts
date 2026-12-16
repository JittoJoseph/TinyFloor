import { useSyncExternalStore } from "react";
import type { MeetingChatMessage, MeetingReaction } from "shared-protocol/messages";

/**
 * The meeting you're in, as said and felt: its own chat (kept by the room
 * while the meeting lasts, so joining late you read what was said) and the
 * reactions floating up over the stage. Fed by the room's socket
 * (MessageHandler); sent through the call (callManager.say, .react).
 */
export interface FloatingReaction {
  key: number;
  id: string;
  emoji: MeetingReaction;
  /** Where along the stage's foot it rises from, 0 to 1. */
  lane: number;
}

interface ChatState {
  messages: MeetingChatMessage[];
  /** Said by others since you last had the chat open. */
  unread: number;
  reactions: FloatingReaction[];
}

const EMPTY: ChatState = { messages: [], unread: 0, reactions: [] };
let state: ChatState = EMPTY;
/** How many chats are open and in sight (the stage's, a board's column): while any is, nothing said is unread. */
let reading = 0;
let next = 0;
const listeners = new Set<() => void>();
const newMessageListeners = new Set<(message: MeetingChatMessage) => void>();

function set(change: Partial<ChatState>) {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
}

/** How long a reaction takes to float up and fade. */
export const REACTION_MS = 3200;

export const meetingChat = {
  /** Joined a meeting: what was said in it so far, all of it read. */
  joined(chat: MeetingChatMessage[] = []) {
    set({ messages: chat, unread: 0, reactions: [] });
  },
  left() {
    set(EMPTY);
  },
  said(message: MeetingChatMessage, selfId: string | null) {
    if (state.messages.some((one) => one.id === message.id)) return;
    const mine = message.from === selfId;
    set({ messages: [...state.messages, message].slice(-200), unread: reading || mine ? state.unread : state.unread + 1 });
    if (!mine) newMessageListeners.forEach((listener) => listener(message));
  },
  reacted(id: string, emoji: MeetingReaction) {
    // A few at once at most: a burst from everyone stays readable, and cheap to draw.
    const reaction = { key: next++, id, emoji, lane: 0.12 + Math.random() * 0.76 };
    set({ reactions: [...state.reactions, reaction].slice(-24) });
    setTimeout(() => set({ reactions: state.reactions.filter((one) => one.key !== reaction.key) }), REACTION_MS);
  },
  /** A chat opened in sight (true) or closed or covered (false): while any is, nothing said is unread. */
  setReading(on: boolean) {
    reading = Math.max(0, reading + (on ? 1 : -1));
    if (on && state.unread) set({ unread: 0 });
  },
  /** Hears each message someone else says, for a glance at it while the chat is closed. */
  onNewMessage(listener: (message: MeetingChatMessage) => void): () => void {
    newMessageListeners.add(listener);
    return () => newMessageListeners.delete(listener);
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMeetingChat(): ChatState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}
