"use client";

import { useState } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Footprints, Link2, MoreHorizontal, Radio } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useOffice } from "@/components/app/OfficeShell";
import { useWalkTo } from "@/components/app/place";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem } from "@/components/ui/Menu";
import { CLIENT_NAMES, isClientMark } from "@/lib/agentClients";
import { AgentSheet } from "./AgentSheet";
import { DotWave, Sheen, type AgentNow } from "./AgentState";

/**
 * At the top of a conversation with an agent: what it's on, or what it needs
 * from you, and whether what you write reaches it now (it's waiting for
 * messages) or on its next call or run. Its desk is a press away, and whoever
 * may change it can keep it listening or connect it again from here.
 */
export function AgentPanel({ id, name, now, compact = false }: { id: string; name: string; now: AgentNow; compact?: boolean }) {
  const t = useTranslations("agentPanel");
  const format = useFormatter();
  const clock = useNow({ updateInterval: 60_000 });
  const { user } = useAuth();
  const { office, overview } = useOffice();
  const walkTo = useWalkTo();
  const [sheet, setSheet] = useState<"keep" | "again" | null>(null);

  const agent = overview.agents?.find((one) => one.id === id);
  const mine = !!agent && (agent.owner.id === user?.id || office.role === "admin");
  const tool = isClientMark(agent?.client) && agent.client !== "mcp" ? CLIENT_NAMES[agent.client] : null;
  const owner = agent && agent.owner.id !== user?.id ? agent.owner.name : null;

  // The first line: what it's doing, in its own words.
  const headline = now.ready ? (
    <span className="flex min-w-0 items-center gap-2 text-foreground">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
      <span className="truncate">{t("ready")}</span>
    </span>
  ) : now.state === "working" ? (
    <span className="flex min-w-0 items-center gap-2">
      <DotWave />
      <Sheen className="truncate">{now.doing ?? t("working")}</Sheen>
    </span>
  ) : now.state === "waiting" ? (
    <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-foreground" />
      <span className="truncate">{now.asking ? t("asks", { question: now.asking }) : t("needsYou")}</span>
    </span>
  ) : (
    <span className="flex min-w-0 items-center gap-2 text-foreground">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full border border-muted-foreground/60" />
      <span className="truncate">{t("notRunning")}</span>
    </span>
  );

  // The second: whether what you write reaches it now, and when it doesn't, when it will.
  const reach = now.listening
    ? t("listening")
    : now.state === "idle"
      ? owner
        ? t("idleTheirs", { owner, tool: tool ?? t("itsApp") })
        : t("idle")
      : t("busy");
  // Idle, what it last got done says more than when it reads (the box and your message say that).
  const last =
    now.state === "idle" && now.last
      ? t("last", { text: now.last.text, when: format.relativeTime(Math.min(now.last.at, clock.getTime()), { now: clock, style: "narrow" }) })
      : null;

  return (
    <div className={cn("shrink-0", compact ? "px-2.5 pt-2.5" : "px-4 pt-3 sm:px-5")}>
      <div className="squircle flex items-center gap-3 rounded-[18px] border border-border bg-background py-2.5 pe-2 ps-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[13.5px] leading-[19px] text-muted-foreground">
          {headline}
          <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-[17px]">
            {now.listening && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />}
            <span className="truncate">{last ?? reach}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {mine && !now.listening && !compact && (
            <button
              type="button"
              onClick={() => setSheet("keep")}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              {t("keep")}
            </button>
          )}
          <IconButton label={t("seeDesk", { name })} size="sm" bare icon={<Footprints />} onClick={() => walkTo(id)} />
          {mine && (
            <Menu align="end" width={220} trigger={<IconButton label={t("more")} size="sm" icon={<MoreHorizontal />} bare />}>
              {compact && !now.listening && (
                <MenuItem icon={<Radio />} onSelect={() => setSheet("keep")}>
                  {t("keep")}
                </MenuItem>
              )}
              <MenuItem icon={<Link2 />} onSelect={() => setSheet("again")}>
                {t("connectAgain")}
              </MenuItem>
            </Menu>
          )}
        </div>
      </div>
      {sheet && <AgentSheet open again={id} start={sheet === "keep" ? "keep" : undefined} onClose={() => setSheet(null)} />}
    </div>
  );
}
