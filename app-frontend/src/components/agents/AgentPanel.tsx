"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { X } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useOffice } from "@/components/app/OfficeShell";
import { CLIENT_NAMES, isClientMark } from "@/lib/agentClients";
import { EASE_OUT } from "@/lib/ease";
import { OrbPlace } from "./AgentOrb";
import { AgentSheet } from "./AgentSheet";
import { Sheen, type AgentNow } from "./AgentState";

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

/**
 * At the top of a conversation with an agent while it's busy with nothing, as
 * small as its words: that it's ready, or that it isn't running, and what it
 * last got done. What's under it fades out as it scrolls away.
 * Whoever may, connects it from here when it isn't running.
 */
export function RestingCard({ id, now, compact = false }: { id: string; now: AgentNow; compact?: boolean }) {
  const t = useTranslations("agentPanel");
  const format = useFormatter();
  const clock = useNow({ updateInterval: 60_000 });
  const { user } = useAuth();
  const { office, overview } = useOffice();
  const [sheet, setSheet] = useState(false);

  const agent = overview.agents?.find((one) => one.id === id);
  const off = now.state === "idle";
  const mine = !!agent && (agent.owner.id === user?.id || office.role === "admin");
  const tool = isClientMark(agent?.client) && agent.client !== "mcp" ? CLIENT_NAMES[agent.client] : null;
  // Not running and someone else's: who to ask. Otherwise what it last got done, if it said.
  const under =
    off && agent && !mine && tool
      ? { text: t("theirs", { owner: agent.owner.name, tool }) }
      : now.last
        ? { text: now.last.text, when: format.relativeTime(Math.min(now.last.at, clock.getTime()), { now: clock, style: "narrow" }) }
        : null;

  return (
    <div className={cn("flex justify-center px-4 pb-2.5", compact ? "pt-2.5" : "pt-3")}>
      <div
        className={cn(
          "flex min-h-[52px] min-w-0 max-w-[26rem] items-center gap-3 rounded-full border border-border bg-card py-1.5 ps-2 shadow-[0_2px_6px_-2px_rgb(0_0_0/0.12)]",
          off && mine ? "pe-2.5" : "pe-6",
        )}
      >
        <OrbPlace slot="card" size={38} />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium leading-[19px] text-foreground">{off ? t("notRunning") : t("ready")}</p>
          {under && (
            <p className="flex text-[12.5px] leading-[17px] text-muted-foreground">
              <span className="min-w-0 truncate">{under.text}</span>
              {"when" in under && <span className="shrink-0 whitespace-pre"> · {under.when}</span>}
            </p>
          )}
        </div>
        {off && mine && (
          <button
            type="button"
            onClick={() => setSheet(true)}
            className="ms-2 h-8 shrink-0 cursor-pointer rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background transition-opacity hover:opacity-90 active:opacity-80"
          >
            {t("connect")}
          </button>
        )}
      </div>
      {sheet && <AgentSheet open again={id} onClose={() => setSheet(false)} />}
    </div>
  );
}

/**
 * Over the box: what the agent you're talking with is up to now. While it
 * shows in a channel, what you write reaches it without naming it; `onEnd`
 * stops that.
 */
export function AgentLine({
  words,
  busy,
  strong,
  onEnd,
  endLabel,
  compact = false,
}: {
  words: string;
  /** At something: the words have a sheen passing over them. */
  busy: boolean;
  /** It needs you. */
  strong: boolean;
  onEnd?: () => void;
  endLabel?: string;
  compact?: boolean;
}) {
  return (
    <div role="status" className={cn("flex h-9 items-center gap-2.5 pb-2.5 text-[13.5px]", compact ? "pe-3 ps-4" : "pe-5 ps-6 sm:pe-6 sm:ps-7")}>
      <OrbPlace slot="line" size={22} />
      <motion.span key={words} initial={{ opacity: 0.35 }} animate={{ opacity: 1 }} transition={{ duration: 0.22 }} className="flex min-w-0 flex-1">
        {busy ? (
          <Sheen className="truncate">{words}</Sheen>
        ) : (
          <span className={cn("truncate", strong ? "font-medium text-foreground" : "text-muted-foreground")}>{words}</span>
        )}
      </motion.span>
      {onEnd && (
        <button
          type="button"
          aria-label={endLabel}
          title={endLabel}
          onClick={onEnd}
          className="squircle flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[9px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
