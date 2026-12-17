"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import type { BoardDoc } from "shared-protocol/board";
import { Whiteboard } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { AvatarStack } from "@/components/character/Avatar";
import { boards } from "@/lib/boards";
import { useCall } from "@/lib/useCall";

/** Your call's board, or your meeting's, while someone else is on it and you aren't: who, and how to join them. */
export interface BoardActivity {
  doc: BoardDoc;
  /** Who is on it, the first to come first. */
  others: string[];
  /** What it says: who's on it, by name. */
  line: string;
  join: () => void;
}

export function useBoardActivity(): BoardActivity | null {
  const t = useTranslations("board");
  const { meeting, peers, meetingPeers } = useCall("meeting", "peers", "meetingPeers");
  const snapshot = useSyncExternalStore(boards.subscribe, boards.getSnapshot, boards.getServerSnapshot);
  const doc = boards.forCall({ meeting, peers });
  if (!doc || snapshot.open === doc) return null;
  const others = boards.othersAt(doc);
  if (!others.length) return null;
  const names = new Map([...peers, ...meetingPeers].map((person) => [person.id, person.name]));
  const first = names.get(others[0]) ?? "";
  return {
    doc,
    others,
    line: others.length > 1 ? t("offerMany", { name: first, count: others.length - 1 }) : t("offer", { name: first }),
    join: () => boards.open(doc),
  };
}

/** How a row grows out of the foot of a card, and folds back into it. */
const GROW = { type: "spring", stiffness: 420, damping: 38, mass: 0.9 } as const;

/**
 * A row at the foot of a call's card (CallDuo, CallWindow), grown out of it
 * while something is going on that you can join: the board, a shared screen.
 * What it is, what's happening on it, and the one way in. Its corners are the
 * halves' above it, so the card stays one piece.
 */
export function CardRow({
  shown,
  icon,
  line,
  action,
  onAction,
  radius,
  tile,
  className,
}: {
  shown: boolean;
  icon: ReactNode;
  line: string;
  action: string;
  onAction: () => void;
  /** The halves' corner, so the row's runs parallel to theirs. */
  radius: number;
  /** What its action opens, so the keys can come back to it. */
  tile?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {shown && (
        <motion.div
          key="row"
          initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={reduce ? { opacity: 1 } : { height: "auto", opacity: 1 }}
          exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={reduce ? { duration: 0.12 } : { height: GROW, opacity: { duration: 0.18 } }}
          className="col-span-2 overflow-hidden"
        >
          <div
            className={cn("squircle mt-[var(--row-gap,6px)] flex h-12 items-center gap-2.5 pe-1.5 ps-1.5", className)}
            style={{ borderRadius: radius }}
          >
            <span className="squircle relative flex size-9 shrink-0 items-center justify-center rounded-[13px] bg-foreground/[0.07] text-foreground [&_svg]:size-[18px]">
              {icon}
              {/* Going on right now. */}
              <span aria-hidden className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full bg-ok shadow-[0_0_0_2px_var(--row-bg,var(--ui-card))]" />
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{line}</span>
            <button
              type="button"
              onClick={onAction}
              data-tile={tile}
              className="squircle inline-flex h-9 shrink-0 cursor-pointer items-center rounded-[13px] bg-foreground px-3.5 text-[13px] font-semibold text-background outline-none transition-[background-color,transform] hover:bg-foreground/90 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97]"
            >
              {action}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The board's row, for a call's card; on a narrow one (`short`), just "Board", the dot saying it's going on. */
export function BoardRow({ radius, short, className }: { radius: number; short?: boolean; className?: string }) {
  const t = useTranslations("board");
  const activity = useBoardActivity();
  return (
    <CardRow
      shown={!!activity}
      icon={<Whiteboard />}
      line={short ? t("title.call") : (activity?.line ?? "")}
      action={t("join")}
      onAction={() => activity?.join()}
      radius={radius}
      className={className}
    />
  );
}

/**
 * The board in a meeting, over the stage just above its bar: whose faces are
 * on it, and Join, in the bar's own black. It comes while anyone else has it
 * open and goes once you're on it too.
 */
export function BoardPill() {
  const t = useTranslations("board");
  const reduce = useReducedMotion();
  const activity = useBoardActivity();
  return (
    <AnimatePresence>
      {activity && (
        <motion.div
          key="board"
          role="status"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
          transition={reduce ? { duration: 0.12 } : { type: "spring", stiffness: 520, damping: 36, mass: 0.8 }}
          className="dark squircle flex h-12 max-w-full items-center gap-2.5 rounded-[20px] bg-[#09090a] pe-1.5 ps-1.5 text-foreground shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_16px_36px_-16px_rgb(0_0_0/0.6)]"
        >
          <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[13px] bg-white/[0.08] [&_svg]:size-[18px]">
            <Whiteboard />
          </span>
          <span className="min-w-0 truncate text-[13px] font-medium">{activity.line}</span>
          <AvatarStack people={activity.others.map((id) => ({ id }))} size={26} max={3} ring="#09090a" className="ms-0.5" />
          <button
            type="button"
            onClick={activity.join}
            className="squircle ms-1 inline-flex h-9 shrink-0 cursor-pointer items-center rounded-[13px] bg-white px-3.5 text-[13px] font-semibold text-black outline-none transition-[background-color,transform] hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/50 active:scale-[0.97]"
          >
            {t("join")}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
