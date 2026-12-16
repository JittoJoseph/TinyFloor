let last: Element | null | undefined;
let typing = false;

/**
 * Whether the keyboard belongs to a text field right now. The floor's keys are
 * not captured, so without this, typing "w" in chat would also walk you north.
 * Asked every frame, so it's worked out again only when focus has moved.
 */
export function typingElsewhere(): boolean {
  const element = typeof document === "undefined" ? null : document.activeElement;
  if (element !== last) {
    last = element;
    typing = element instanceof HTMLElement && (element.isContentEditable || element.matches("input, textarea, select"));
  }
  return typing;
}
