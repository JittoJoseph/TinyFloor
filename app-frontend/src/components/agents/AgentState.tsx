"use client";

import { useTranslations } from "next-intl";
import type { AgentLast, AgentState } from "shared-protocol/agent";
import { cn } from "web-shared/lib/utils";
import { usePlace } from "@/components/app/place";
import { useFloor } from "@/lib/floor";
import { Comet } from "./Comet";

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

/**
 * What an agent is up to, in a line under its name (its card on the floor,
 * People): what it's working on, thinking mark first; what it asked, in ink,
 * the one that should catch the eye; or quietly, that it's free or not running.
 */
export function AgentStateLine({ now, className }: { now: AgentNow; className?: string }) {
  const t = useTranslations("agentState");
  const tStatus = useTranslations("status");
  const quiet = (words: string) => <span className={cn("block min-w-0 truncate text-muted-foreground", className)}>{words}</span>;
  if (now.ready) return quiet(tStatus("available.label"));
  if (now.state === "working") {
    return (
      <span className={cn("flex min-w-0 items-center gap-1.5 text-foreground", className)}>
        <Comet size={13} />
        <Sheen className="truncate">{now.doing ?? t("working")}</Sheen>
      </span>
    );
  }
  if (now.state === "waiting") return <span className={cn("block min-w-0 truncate font-medium text-foreground", className)}>{now.asking ?? t("needsYou")}</span>;
  return quiet(t("notRunning"));
}
