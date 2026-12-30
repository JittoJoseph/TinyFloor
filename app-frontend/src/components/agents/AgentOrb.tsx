"use client";

import { useEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { cn } from "web-shared/lib/utils";
import { leanTo, onOrbFrame, paintOrb, weightsFor, type OrbLook } from "@/lib/agentOrb";
import { usePrefs } from "@/lib/prefs";

/** Where it holds still, it's drawn at this moment. */
const STILL_AT = 1.2;
/** How often the ink is read again from the page, for a theme changed meanwhile. */
const INK_EVERY_MS = 500;

/** Whether the orb holds still: asked for less motion, or to spare the battery. */
function useStill() {
  const system = useReducedMotion();
  const { reduceMotion, batterySaver } = usePrefs();
  return !!system || reduceMotion || batterySaver;
}

/** An agent's orb in a line or a card, in the colour of the text around it. */
export function AgentOrb({ look, size, className }: { look: OrbLook; size: number; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const weights = useRef(weightsFor(look));
  const still = useStill();

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let ink = "";
    let inkAt = -Infinity;
    return onOrbFrame((now, dt) => {
      const fresh = now - inkAt > INK_EVERY_MS;
      if (fresh) {
        const next = getComputedStyle(element).color;
        // Holding still, there's nothing new to draw but another colour.
        if (still && next === ink) return void (inkAt = now);
        ink = next;
        inkAt = now;
      } else if (still) return;
      leanTo(weights.current, look, still ? Infinity : dt);
      paintOrb(element, size, weights.current, still ? STILL_AT : now / 1000, ink);
    });
  }, [look, size, still]);

  return <canvas ref={canvas} aria-hidden className={cn("shrink-0", className)} style={{ width: size, height: size }} />;
}

/** Where the orb can sit in a conversation: a card and a line each keep a place for it. */
export type OrbSlot = "card" | "line";

export function OrbPlace({ slot, size }: { slot: OrbSlot; size: number }) {
  return <span aria-hidden data-orb-slot={slot} className="shrink-0" style={{ width: size, height: size }} />;
}

/** After something moved, how long its place is followed. */
const FOLLOW_MS = 700;

/**
 * One orb for a whole conversation, going from the card at the top to the line
 * over the box and back as the agent rests and works. It lies over them and
 * follows whichever place it's meant to be in, looking for it only while
 * something there is moving. `slot` null: gone.
 */
export function RoamingOrb({ look, slot, root }: { look: OrbLook; slot: OrbSlot | null; root: RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const weights = useRef(weightsFor(look));
  const at = useRef({ x: 0, y: 0, size: 0, shown: 0 });
  const to = useRef({ x: 0, y: 0, size: 0 });
  const still = useStill();

  // Not a layout effect: those run before the pane around it has its ref.
  useEffect(() => {
    const element = canvas.current;
    const pane = root.current;
    if (!element || !pane) return;
    let ink = "";
    let inkAt = -Infinity;
    // Until it has found its place, it keeps looking: on a busy page the first frame can come late.
    let found = false;
    let followUntil = 0;
    const moved = () => {
      followUntil = performance.now() + FOLLOW_MS;
    };
    // The box growing under it, the window changing: its place moves without the agent doing anything.
    const watch = new ResizeObserver(moved);
    watch.observe(pane);
    for (const child of pane.children) if (child !== element) watch.observe(child);

    const stop = onOrbFrame((now, dt) => {
      const here = at.current;
      if (slot && (!found || now < followUntil)) {
        const place = pane.querySelector<HTMLElement>(`[data-orb-slot="${slot}"]`);
        if (place) {
          if (!found) {
            found = true;
            followUntil = now + FOLLOW_MS;
          }
          const spot = place.getBoundingClientRect();
          const frame = pane.getBoundingClientRect();
          to.current = { x: spot.left - frame.left, y: spot.top - frame.top, size: place.offsetWidth };
        }
      }
      const by = still ? 1 : 1 - Math.exp(-dt * 9);
      // Not on screen yet: it appears in its place rather than flying in.
      const jump = here.size === 0 || here.shown < 0.02;
      for (const key of ["x", "y", "size"] as const) here[key] += (to.current[key] - here[key]) * (jump ? 1 : by);
      here.shown += ((slot && to.current.size ? 1 : 0) - here.shown) * by;
      element.style.opacity = here.shown < 0.02 ? "0" : String(here.shown);
      if (here.shown < 0.02 || !here.size) return;
      element.style.width = element.style.height = `${here.size}px`;
      element.style.transform = `translate(${here.x}px, ${here.y}px)`;
      if (now - inkAt > INK_EVERY_MS) {
        ink = getComputedStyle(element).color;
        inkAt = now;
      }
      if (slot) leanTo(weights.current, look, still ? Infinity : dt);
      paintOrb(element, here.size, weights.current, still ? STILL_AT : now / 1000, ink);
    });
    return () => {
      stop();
      watch.disconnect();
    };
  }, [look, slot, root, still]);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none absolute left-0 top-0 z-10 text-foreground opacity-0" />;
}
