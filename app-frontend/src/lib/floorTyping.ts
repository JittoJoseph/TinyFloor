/**
 * The bubble over someone writing (PlayerManager.setTyping), between the floor
 * and the app: the floor shows it, the app names it in your language and opens
 * what it's about when it's clicked (FloorTyping).
 */

/** A bubble was clicked: `channel` is where its writer, `writer`, is writing. */
export const OPEN_TYPING_EVENT = "openTyping";

let label = (name: string) => name;

/** How a bubble reads to a screen reader ("Sam is typing"), set by the app in your language. */
export function setTypingLabel(next: (name: string) => string) {
  label = next;
}

export function typingLabel(name: string): string {
  return label(name);
}

export function openTyping(channel: string, writer: string) {
  window.dispatchEvent(new CustomEvent(OPEN_TYPING_EVENT, { detail: { channel, writer } }));
}
