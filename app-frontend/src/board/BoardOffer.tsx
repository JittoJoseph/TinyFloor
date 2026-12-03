"use client";

import { AvatarOf } from "@/components/character/Avatar";
import { useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import { Whiteboard, X } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { surface } from "@/components/room/ui";
import { boards } from "@/lib/boards";
import { EASE_OUT } from "@/lib/ease";
import { useCall } from "@/lib/useCall";

/**
 * Someone on your call, or in your meeting, has its board open: who, and a
 * way to join them, as a strip at the top. Like starting an activity in a
 * voice channel, opening the board doesn't pull anyone else in; it's there to
 * join, and put away it stays away until someone new opens it.
 */
export function BoardOffer() {
  const t = useTranslations("board");
  const reduce = useReducedMotion();
  const { meeting, peers, meetingPeers } = useCall();
  const snapshot = useSyncExternalStore(boards.subscribe, boards.getSnapshot, boards.getServerSnapshot);
  /** Put away for these people at this board: offered again only for someone not among them. */
  const [dismissed, setDismissed] = useState<{ doc: string; ids: string[] } | null>(null);

  const doc = boards.forCall({ meeting, peers });
  const others = doc ? boards.othersAt(doc) : [];
  // Someone who has left the board since is let go of: when they open it again, it's offered again.
  if (dismissed && dismissed.ids.some((id) => !others.includes(id))) setDismissed({ doc: dismissed.doc, ids: dismissed.ids.filter((id) => others.includes(id)) });
  const fresh = others.filter((id) => !(dismissed?.doc === doc && dismissed.ids.includes(id)));
  const shown = !!doc && fresh.length > 0 && snapshot.open !== doc;
  const names = new Map([...peers, ...meetingPeers].map((person) => [person.id, person.name]));
  const first = names.get(fresh[0] ?? others[0]) ?? "";

  return (
    <div
      // Above the Meetings page too (z-60), which comes after the floor: the offer is for wherever you are.
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-[65] flex justify-center px-3 sm:pt-4",
        // On a phone it's under the call's own card (CallCards): a call between two is a card that tall,
        // its two halves 5:4 across the screen's width; otherwise under the call's strip of people.
        !meeting && peers.length === 1 ? "pt-[calc(4rem+min(21rem,100vw-1.5rem)*0.4+0.85rem)]" : "pt-[6.25rem]",
      )}
    >
      <AnimatePresence>
        {shown && (
          <motion.div
            key={doc}
            role="status"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -12 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className={cn(surface, "pointer-events-auto flex h-12 max-w-full items-center gap-2.5 rounded-full pe-1.5 ps-2")}
          >
            <span className="flex items-center -space-x-2">
              {others.slice(0, 3).map((id) => (
                <AvatarOf key={id} id={id} size={30} ring="var(--ui-card)" />
              ))}
            </span>
            <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
              {others.length > 1 ? t("offerMany", { name: first, count: others.length - 1 }) : t("offer", { name: first })}
            </span>
            <button
              type="button"
              onClick={() => doc && boards.open(doc)}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background transition-colors hover:bg-foreground/90"
            >
              <Whiteboard className="size-4" />
              {t("join")}
            </button>
            <button
              type="button"
              title={t("notNow")}
              aria-label={t("notNow")}
              onClick={() => doc && setDismissed({ doc, ids: others })}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
