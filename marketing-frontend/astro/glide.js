// The landing page's wheel scrolling glides: each turn of the wheel carries
// the page on for a second or so, quick at first, then settling. Only the
// wheel (and trackpad): touch, keys, links and the scrollbar stay the
// browser's own, and take over at once from a glide under way.
const DURATION = 1100;
const ease = (t) => Math.min(1, 1.001 - 2 ** (-10 * t));

const root = document.documentElement;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0;
let from = 0;
let to = 0;
let at = 0;
let last = 0;
let elapsed = 0;

const stop = () => {
  cancelAnimationFrame(frame);
  frame = last = 0;
};

// Time runs from frame to frame, never from the wheel event: an event lands
// after its frame's own time, and would hold the page still for that frame.
function step(now) {
  elapsed += last ? now - last : 1000 / 60;
  last = now;
  const t = Math.min(1, elapsed / DURATION);
  at = from + (to - from) * ease(t);
  scrollTo({ top: at, behavior: "instant" });
  if (t < 1) frame = requestAnimationFrame(step);
  else stop();
}

/** Whether something under the pointer scrolls by itself that way: it keeps the wheel. */
function scrollsInside(event) {
  for (const el of event.composedPath()) {
    if (el === document.body || el === root) return false;
    if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight + 1) continue;
    if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    if (event.deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
  }
  return false;
}

addEventListener(
  "wheel",
  (event) => {
    // Zooming, sideways, or with the menu open: left alone.
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || calm.matches) return;
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (document.querySelector("dialog[open]") || root.style.overflow === "hidden" || scrollsInside(event)) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 100 / 6 : event.deltaMode === 2 ? innerHeight : 1;
    const end = root.scrollHeight - root.clientHeight;
    if (!frame) at = to = scrollY;
    to = Math.min(end, Math.max(0, to + event.deltaY * unit));
    from = at;
    elapsed = 0;
    if (!frame && to !== at) frame = requestAnimationFrame(step);
  },
  { passive: false },
);
for (const type of ["pointerdown", "keydown", "touchstart", "hashchange"]) addEventListener(type, stop, { passive: true, capture: true });
