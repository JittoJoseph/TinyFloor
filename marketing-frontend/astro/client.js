import "./integrations/start";
import "./tools/start";
import { proPrice } from "@/lib/plans";

// Keep the static document usable before these enhancements load.
const desktop = matchMedia("(min-width: 64rem)");
const menu = document.querySelector(".tf-header dialog");
if (menu) {
  const trigger = menu.previousElementSibling;
  const root = document.documentElement;
  let overflow;
  trigger.onclick = () => {
    overflow = root.style.overflow;
    menu.showModal();
    trigger.setAttribute("aria-expanded", "true");
    root.style.overflow = "hidden";
  };
  menu.addEventListener("close", () => {
    trigger.setAttribute("aria-expanded", "false");
    root.style.overflow = overflow;
  });
  desktop.addEventListener("change", () => {
    if (desktop.matches && menu.open) menu.close();
  });
  menu.onclick = (e) => {
    if (e.target.closest("button,a")) menu.close();
  };
}
for (const [selector, media] of [
  ['footer details[name],footer details[class*="group/column"]', matchMedia("(min-width:40rem)")],
  ["main nav details", desktop],
]) {
  const reset = () => document.querySelectorAll(selector).forEach((d) => (d.open = media.matches));
  reset();
  media.addEventListener("change", reset);
}
// Glass bounds in floor-export pixels [left, top, width, optional height under blinds].
// Only the visible office runs the CSS cycle. No timers or per-frame JS.
const glass = document.querySelector("[data-glass]");
if (glass) {
  const phone = matchMedia("(max-width: 639px)");
  const wide = [[168,102,80,12], [488,22,48], [840,86,80], [1000,86,80],
    [40,790,48], [424,790,48], [712,790,80], [1032,790,80]];
  const narrow = [[104,22,48], [520,86,80], [40,726,80], [200,726,80], [488,742,48,12], [616,726,48]];
  let remaining = [];
  let last;
  function nextPane() {
    if (!remaining.length) remaining = (phone.matches ? narrow : wide).slice();
    let index = Math.floor(Math.random() * remaining.length);
    if (remaining[index] === last) index = (index + 1) % remaining.length;
    last = remaining.splice(index, 1)[0];
    const [x, y, w, h = 28] = last;
    const sx = 100 / (phone.matches ? 736 : 1184);
    const sy = 100 / (phone.matches ? 768 : 832);
    // A transform keeps each window change out of layout-shift accounting.
    // Both axes use the office width because the floor always keeps its aspect ratio.
    Object.assign(glass.style, {
      transform: `translate(${x * sx}cqw, ${y * sx}cqw)`,
      width: w * sx + "%",
      height: h * sy + "%",
    });
  }
  nextPane();
  glass.addEventListener("animationiteration", nextPane);
  phone.addEventListener("change", () => {
    remaining = [];
    nextPane();
  });
}

const parts = "[data-reveal],[data-reveal-words],[data-reveal-laurel]";
let revealEnd = false;
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (target.hasAttribute("data-loop")) {
        target.toggleAttribute("data-in-view", isIntersecting);
        continue;
      }
      if (!isIntersecting) continue;
      if (target.hasAttribute("data-motion")) {
        target.setAttribute("data-playing", "");
        Promise.allSettled(target.getAnimations({ subtree: true }).map((a) => a.finished)).then(() =>
          target.removeAttribute("data-playing"),
        );
      } else target.setAttribute("data-revealed", "");
      observer.unobserve(target);
    }
  });
  document.documentElement.classList.add("revealing");
  document.querySelectorAll(parts + ",[data-motion],[data-loop]").forEach((el) => observer.observe(el));
  revealEnd = true;
}

const track = document.querySelector(".tf-scroll");
if (track) {
  const header = document.querySelector(".tf-header");
  const thumb = track.firstElementChild;
  const timeline = CSS.supports("animation-timeline", "scroll(root)");
  let range, travel, offset, timer;
  // Read geometry only on resize. During a scroll the browser moves the
  // thumb, and the header changes state only when crossing its threshold.
  function position(y) {
    // Allow small reversals near the top without restarting the transition.
    if (header && (y >= 28 || y <= 6)) {
      const next = String(y >= 28);
      if (header.dataset.scrolled !== next) header.dataset.scrolled = next;
    }
    if (revealEnd && range && y >= range - 4) {
      revealEnd = false;
      document.querySelectorAll(parts).forEach((el) => el.setAttribute("data-revealed", ""));
    }
    if (!timeline && range) thumb.style.transform = "translateY(" + travel * Math.min(1, Math.max(0, y / range)) + "px)";
  }
  function measure() {
    const page = document.documentElement.scrollHeight,
      height = track.clientHeight;
    range = Math.max(0, page - document.documentElement.clientHeight);
    const size = Math.min(height, Math.max(42, (height * height) / page));
    const y = scrollY;
    travel = height - size;
    track.style.visibility = range ? "visible" : "hidden";
    thumb.style.height = size + "px";
    if (timeline) thumb.style.setProperty("--travel", travel + "px");
    position(y);
  }
  const resize = new ResizeObserver(measure);
  resize.observe(document.body);
  resize.observe(track);
  addEventListener(
    "scroll",
    () => {
      position(scrollY);
      track.toggleAttribute("data-moving", true);
      clearTimeout(timer);
      timer = setTimeout(() => track.removeAttribute("data-moving"), 750);
    },
    { passive: true },
  );
  function drag(e) {
    if (travel && track.hasPointerCapture(e.pointerId)) scrollTo({ top: ((e.clientY - offset) / travel) * range, behavior: "instant" });
  }
  track.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    const box = thumb.getBoundingClientRect();
    offset = e.target === thumb ? e.clientY - box.top : box.height / 2;
    track.setPointerCapture(e.pointerId);
    track.setAttribute("data-dragging", "");
    drag(e);
  };
  track.onpointermove = drag;
  track.onlostpointercapture = () => track.removeAttribute("data-dragging");
}

for (const input of document.querySelectorAll("input[data-pricing]")) {
  const { labels, low, high, covers, free } = JSON.parse(input.dataset.pricing);
  const money = new Intl.NumberFormat(document.documentElement.lang, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const [ours, theirs] = input.nextElementSibling.querySelectorAll("dd bdi");
  const caption = input.nextElementSibling.querySelector("dt");
  function update() {
    const n = input.valueAsNumber;
    const people = labels.people.replace("{count}", n);
    input.style.setProperty("--share", ((n - input.min) / (input.max - input.min)) * 100 + "%");
    input.previousElementSibling.lastElementChild.textContent = people;
    input.setAttribute("aria-valuetext", people);
    caption.textContent = n <= free ? labels.freeNote : labels.ours;
    if (n > covers) caption.appendChild(document.createElement("small")).textContent = labels.stepNote;
    ours.textContent = money.format(n <= free ? 0 : proPrice(n));
    theirs.textContent = money.format(n * low) + "–" + money.format(n * high);
  }
  input.oninput = update;
  addEventListener("pageshow", update);
}
