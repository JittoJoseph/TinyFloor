"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";
import { X } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { AvatarOf } from "@/components/character/Avatar";
import { useAuth } from "@/contexts/AuthContext";
import { useOffice } from "@/components/app/OfficeShell";
import { CLIENT_NAMES, ClientLogo, isClientMark } from "@/lib/agentClients";
import { EASE_OUT } from "@/lib/ease";
import { AgentSheet } from "./AgentSheet";
import { Sheen } from "./AgentState";
import { Comet } from "./Comet";

/** Opens and closes at its own height, keeping its words until it's shut. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="fold"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0, transition: { height: { duration: 0.28, ease: EASE_OUT }, opacity: { duration: 0.12 } } }}
          transition={{ height: { duration: 0.34, ease: EASE_OUT }, opacity: { duration: 0.2, delay: 0.06 } }}
          className="shrink-0 overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** An answer or a next step to press: filled for the first answer, muted for the others, outlined for what's next. */
export function Pick({ children, look = "muted", onClick }: { children: ReactNode; look?: "first" | "muted" | "line"; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "squircle inline-flex min-h-[34px] max-w-full cursor-pointer items-center justify-center rounded-[12px] px-3.5 py-1.5 text-start text-[13.5px] leading-5 transition-[background-color,transform] duration-150 active:scale-[0.97]",
        look === "first" && "bg-foreground font-medium text-background hover:bg-foreground/90",
        look === "muted" && "bg-muted font-medium text-foreground hover:bg-foreground/[0.12]",
        look === "line" && "border border-border-strong text-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

/**
 * An agent with nothing on, at the end of its conversation: its picture with
 * the tool it runs in, what you'd say to it, and a few things to press: what
 * it offered to do next or, before anything has been said (`first`), ways to
 * start. Not running, it says so, and whoever may connects it from here.
 */
export function AgentRest({
  id,
  name,
  off,
  first,
  asks,
  picks,
  onPick,
  compact = false,
}: {
  id: string;
  name: string;
  off: boolean;
  first: boolean;
  /** Its own words for what's next, when it asked. */
  asks: string | null;
  picks: string[];
  onPick: (text: string) => void;
  compact?: boolean;
}) {
  const t = useTranslations("agentPanel");
  const { user } = useAuth();
  const { office, overview } = useOffice();
  const [sheet, setSheet] = useState(false);
  const agent = overview.agents?.find((one) => one.id === id);
  const mine = !!agent && (agent.owner.id === user?.id || office.role === "admin");
  const client = isClientMark(agent?.client) && agent.client !== "mcp" ? agent.client : null;
  const size = first ? 64 : 52;
  const badge = Math.round(size * 0.42);
  const starts = [t("startChanged"), t("startBug"), t("startExplain")];
  const offered = off ? [] : first ? starts : picks;

  return (
    <div className={cn("flex flex-col items-center gap-3.5 px-[var(--chat-gutter)] text-center", first ? "flex-1 justify-center py-6" : "pb-2 pt-7")}>
      <span className="relative" style={{ width: size, height: size }}>
        <AvatarOf id={id} name={name} size={size} className={cn("transition-opacity duration-300", off && "opacity-40")} />
        {client && (
          <span
            className="absolute -bottom-1 -end-1 flex items-center justify-center rounded-full bg-card text-foreground"
            style={{ width: badge, height: badge }}
          >
            <span className="flex [&_svg]:size-full" style={{ width: Math.round(badge * 0.66), height: Math.round(badge * 0.66) }}>
              <ClientLogo client={client} label={CLIENT_NAMES[client]} />
            </span>
          </span>
        )}
      </span>
      <div>
        <p className={cn("text-balance font-semibold leading-snug text-foreground", first ? "text-[20px]" : compact ? "text-[16px]" : "text-[17px] sm:text-[18px]")}>
          {off ? t("itsOff", { name }) : first ? t("doWhat", { name }) : (asks ?? t("doNext", { name }))}
        </p>
        {off && agent && !mine && client && <p className="mt-1 text-[13px] text-muted-foreground">{t("theirs", { owner: agent.owner.name, tool: CLIENT_NAMES[client] })}</p>}
      </div>
      {off
        ? mine && (
            <Pick look="first" onClick={() => setSheet(true)}>
              {t("connect")}
            </Pick>
          )
        : offered.length > 0 && (
            <div className="flex max-w-full flex-wrap justify-center gap-1.5">
              {offered.map((one) => (
                <Pick key={one} look="line" onClick={() => onPick(one)}>
                  {one}
                </Pick>
              ))}
            </div>
          )}
      {sheet && <AgentSheet open again={id} onClose={() => setSheet(false)} />}
    </div>
  );
}

/** An agent at work, where what it writes will land: the thinking mark and what it's on, with its picture in a channel. */
export function AgentAtWork({ id, words, face }: { id: string; words: string; face: boolean }) {
  return (
    <div role="status" className={cn("flex min-w-0 items-center gap-3 px-[var(--chat-gutter)]", face ? "pt-3" : "pt-5")}>
      {face && (
        <span className="flex w-9 shrink-0 justify-center">
          <AvatarOf id={id} size={28} />
        </span>
      )}
      <span className="flex min-w-0 items-center gap-2.5 text-[14px] leading-5 text-foreground">
        <Comet />
        <Sheen className="truncate">{words}</Sheen>
      </span>
    </div>
  );
}

/**
 * After the last message in a channel, while an agent you're talking with is
 * free: what you write next reaches it without naming it, and here's how to
 * stop that. It's in the conversation, on the messages' own columns, and
 * scrolls with them.
 */
export function AgentHears({ id, words, onEnd, endLabel }: { id: string; words: string; onEnd: () => void; endLabel: string }) {
  return (
    <div className="flex items-center gap-3 px-[var(--chat-gutter)] pt-3 text-[13px] leading-5">
      <span className="flex w-9 shrink-0 justify-center">
        <AvatarOf id={id} size={20} />
      </span>
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate text-muted-foreground">{words}</span>
        <button
          type="button"
          aria-label={endLabel}
          title={endLabel}
          onClick={onEnd}
          className="squircle flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-faint transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </span>
    </div>
  );
}
