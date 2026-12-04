"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ProximityActions, TOUCH_BREAKPOINT } from "@/components/ProximityActions";
import { closeDeskCard, setDeskCardPlacer, useDeskCard } from "@/lib/deskCard";
import { useFloor } from "@/lib/floor";

/** Kept this far from the floor's edges, and this far over the desk. */
const PADDING = 12;
const LIFT = 8;

/**
 * Someone's desk, pressed: what you can do with them, standing over their
 * desk (ProximityActions, the card you get beside them, without the poke).
 * In the office, a wave, a message and talking; not in, a message, which
 * waits for them. It goes on a press anywhere else, on Escape, once you've
 * messaged or asked to talk, and when the desk stops being theirs. Where the
 * desk is goes straight onto it every frame (SeatManager), so it stays on
 * the desk as the camera moves.
 */
export function DeskCard() {
  const card = useDeskCard();
  const reduce = useReducedMotion();
  const person = useFloor().find((one) => one.id === card?.id);
  const [touch, setTouch] = useState(false);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const resize = () => setTouch(window.innerWidth < TOUCH_BREAKPOINT);
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    setDeskCardPlacer((x, y) => {
      const element = frame.current;
      if (!element) return;
      const width = element.offsetWidth;
      const left = Math.min(Math.max(x - width / 2, PADDING), Math.max(PADDING, window.innerWidth - width - PADDING));
      const top = Math.max(y - LIFT, element.offsetHeight + PADDING);
      const tenth = (v: number) => Math.round(v * 10) / 10;
      const transform = `translate3d(${tenth(left)}px, ${tenth(top)}px, 0) translateY(-100%)`;
      if (element.style.transform !== transform) element.style.transform = transform;
    });
    return () => setDeskCardPlacer(null);
  }, []);

  // A press anywhere but on it, or Escape, puts it away.
  useEffect(() => {
    if (!card) return;
    const down = (event: PointerEvent) => {
      if (!frame.current?.contains(event.target as Node)) closeDeskCard();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDeskCard();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [card]);

  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      <AnimatePresence>
        {card && (
          <div
            key={`${card.id}:${card.seat}`}
            ref={frame}
            className="absolute left-0 top-0 will-change-transform"
            // Off the screen until the floor places it, the same frame it appears.
            style={{ transform: "translate3d(-9999px, 0, 0)" }}
          >
            <motion.div
              className="pointer-events-auto origin-bottom"
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0, transition: { type: "spring", stiffness: 520, damping: 34, mass: 0.7 } }}
              exit={reduce ? { opacity: 0, transition: { duration: 0.12 } } : { opacity: 0, scale: 0.7, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] } }}
            >
              <ProximityActions
                player={{ id: card.id, name: person?.name ?? card.name, x: 0, y: 0, status: person?.status ?? "offline", guest: false, note: person?.note ?? null }}
                touch={touch}
                poke={false}
                present={!!person}
                onDone={closeDeskCard}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
