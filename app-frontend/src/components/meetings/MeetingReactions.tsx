"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MEETING_REACTIONS, type MeetingInfo, type MeetingReaction } from "shared-protocol/messages";
import { cn } from "web-shared/lib/utils";
import { REACTION_MS, useMeetingChat } from "@/lib/meetingChat";

/**
 * Reactions rising over the stage from its foot, each with who sent it, and
 * fading near the top. Nothing to click: they pass over the cards.
 */
export function FloatingReactions({ meeting, selfId }: { meeting: MeetingInfo; selfId?: string }) {
  const t = useTranslations("meetings");
  const reactions = useMeetingChat((chat) => chat.reactions);
  const reduce = useReducedMotion();
  const names = new Map(meeting.members.map((one) => [one.id, one.name.split(" ")[0]]));
  const seconds = REACTION_MS / 1000;

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <AnimatePresence>
        {reactions.map((reaction) => (
          <motion.div
            key={reaction.key}
            className="absolute bottom-0 flex flex-col items-center gap-1"
            style={{ left: `${reaction.lane * 100}%` }}
            initial={{ y: 0, opacity: 0, scale: 0.6 }}
            animate={
              reduce
                ? { opacity: [0, 1, 1, 0], scale: 1, y: -120 }
                : {
                    y: [0, -220, -440],
                    x: [0, reaction.lane < 0.5 ? 14 : -14, 0],
                    opacity: [0, 1, 1, 0],
                    scale: [0.6, 1.08, 1, 0.96],
                  }
            }
            transition={{ duration: seconds, ease: "easeOut", times: reduce ? [0, 0.1, 0.8, 1] : undefined }}
          >
            <span className="text-[34px] leading-none [filter:drop-shadow(0_2px_6px_rgb(0_0_0/0.18))]">{reaction.emoji}</span>
            <span className="max-w-[120px] truncate rounded-full bg-foreground/80 px-2 py-0.5 text-[11.5px] font-medium text-background">
              {reaction.id === selfId ? t("you") : (names.get(reaction.id) ?? "")}
            </span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/**
 * The reactions to send, opened from the bar: a row of them above it. It
 * stays open for a few in a row, and closes on Escape or a press elsewhere.
 */
export function ReactionPicker({
  open,
  onClose,
  onReact,
  anchorClassName,
}: {
  open: boolean;
  onClose: () => void;
  onReact: (emoji: MeetingReaction) => void;
  anchorClassName?: string;
}) {
  const t = useTranslations("meetings");
  const ref = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState(0);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (ref.current?.contains(target) || target?.closest("[data-reaction-toggle]")) return;
      onClose();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          role="toolbar"
          aria-label={t("react")}
          initial={{ opacity: 0, y: 6, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.97, transition: { duration: 0.12 } }}
          transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
          className={cn(
            "squircle absolute bottom-full z-30 mb-3 flex items-center gap-0.5 rounded-[18px] border border-border bg-card p-1.5 shadow-[0_8px_24px_rgb(0_0_0/0.12)]",
            anchorClassName,
          )}
        >
          {MEETING_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={t("reactWith", { emoji })}
              onClick={() => {
                // A held-down burst stays a few, not a flood.
                const now = Date.now();
                if (now - last < 250) return;
                setLast(now);
                onReact(emoji);
              }}
              className="flex size-10 cursor-pointer items-center justify-center rounded-[12px] text-[22px] leading-none outline-none transition-[background-color,transform] duration-150 hover:bg-muted active:scale-90 focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {emoji}
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
