"use client";

import { useFormatter, useNow, useTranslations } from "next-intl";
import type { AgentLast, AgentState } from "shared-protocol/agent";
import { cn } from "web-shared/lib/utils";
import { usePlace } from "@/components/app/place";
import { useFloor } from "@/lib/floor";

export interface AgentNow {
  state: AgentState;
  /** What it said it's on, while it's working. */
  doing: string | null;
  /** What it asked, while it's waiting on someone. */
  asking: string | null;
  /** What it last got done, if it said. */
  last: AgentLast | null;
  /** Waiting for messages right now: what's written to it reaches it at once. Otherwise, on its next call. */
  listening: boolean;
  /** Done with what it was asked and listening for what's next: working in name, needing nobody, busy with nothing. */
  ready: boolean;
}

/**
 * What an agent is up to now, from the floor (agents are at their desks for
 * good): null for a person, or before the floor has come. An agent the floor
 * hasn't placed is idle.
 */
export function useAgentNow(id: string | null | undefined): AgentNow | null {
  const place = usePlace();
  const floor = useFloor();
  // Until the floor is here (you're on it too, once it is), what the agent is up to isn't known yet.
  if (!id || !floor.length || !place.people.find((one) => one.id === id)?.agent) return null;
  const here = floor.find((one) => one.id === id);
  const state = here?.agentState ?? "idle";
  const note = here?.note?.text || null;
  return {
    state,
    doing: state === "working" ? note : null,
    asking: state === "waiting" ? note : null,
    last: here?.agentLast ?? null,
    listening: state !== "idle" && !!here?.agentListening,
    ready: state === "working" && !!here?.agentListening && !!here?.agentReady,
  };
}

/** Text with a slow sheen passing over it: a model at work, the way AI tools show it. */
export function Sheen({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("agent-sheen", className)}>{children}</span>;
}

/** Nine dots with a wave crossing them: an agent at work. */
export function DotWave({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("agent-wave", className)}>
      {Array.from({ length: 9 }, (_, index) => (
        <i key={index} style={{ animationDelay: `${((index % 3) + Math.floor(index / 3)) * 0.12}s` }} />
      ))}
    </span>
  );
}

/**
 * An agent's state in a line: what it's working on (the wave, and the words
 * with a sheen), that it needs an answer (ink, the one that should catch the
 * eye), or idle (quiet).
 */
export function AgentStateLine({ now, className }: { now: AgentNow; className?: string }) {
  const t = useTranslations("agentState");
  if (now.ready) return <Ready className={className} label={t("ready")} />;
  if (now.state === "working") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}>
        <DotWave />
        <Sheen className="truncate">{now.doing ?? t("working")}</Sheen>
      </span>
    );
  }
  if (now.state === "waiting") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5 font-medium text-foreground", className)}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-foreground" />
        <span className="truncate">{t("needsYou")}</span>
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full border border-muted-foreground/60" />
      <span className="truncate">{t("idle")}</span>
    </span>
  );
}

/**
 * An agent's line in a list (People): what it's on, with the wave; Needs you
 * and what it asked; or, idle, what it last got done and when.
 */
export function AgentLiveLine({ now, className }: { now: AgentNow; className?: string }) {
  const t = useTranslations("agentState");
  const format = useFormatter();
  const clock = useNow({ updateInterval: 60_000 });
  if (now.ready) return <Ready className={className} label={t("ready")} />;
  if (now.state === "working") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}>
        <DotWave />
        <Sheen className="truncate">{now.doing ?? t("working")}</Sheen>
      </span>
    );
  }
  if (now.state === "waiting") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-foreground" />
        <span className="shrink-0 font-medium text-foreground">{t("needsYou")}</span>
        {now.asking && <span className="truncate text-muted-foreground">· {now.asking}</span>}
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full border border-muted-foreground/60" />
      <span className="truncate">
        {now.last ? `${now.last.text} · ${format.relativeTime(now.last.at, { now: clock, style: "narrow" })}` : t("idle")}
      </span>
    </span>
  );
}

/** Ready for what's next: a quiet line with the listening dot, nothing moving. */
function Ready({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-muted-foreground", className)}>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
      <span className="truncate">{label}</span>
    </span>
  );
}
