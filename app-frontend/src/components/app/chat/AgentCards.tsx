"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AgentCard, AgentLink } from "shared-protocol/chat";
import { Check, ChevronDown, ExternalLink, GitPullRequest } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Fold, Pick } from "@/components/agents/AgentPanel";
import { Sheen } from "@/components/agents/AgentState";
import { Comet } from "@/components/agents/Comet";
import { plainMessage } from "shared-protocol/chatFormat";

/**
 * An agent's card under its words (shared-protocol chat.ts AgentCard): its
 * plan, ticking itself off; a question with answers to press; or where to see
 * what it got done. `live`: it's still going; `paused`: its plan waits on
 * someone's answer; `over`: it has said it's done since. `onAnswer` presses an answer (nothing to press once the
 * question has one).
 */
export function AgentCardView({
  card,
  title,
  live,
  paused = false,
  over = false,
  onAnswer,
}: {
  card: AgentCard;
  title: string;
  live: boolean;
  paused?: boolean;
  over?: boolean;
  onAnswer?: (answer: string) => void;
}) {
  if (card.kind === "plan") return <PlanCard title={plainMessage(title).trim()} steps={card.steps} at={card.at} live={live} paused={paused} over={over} />;
  if (card.kind === "ask") return <Answers options={card.options} answer={card.answer} onAnswer={onAnswer} />;
  return card.links?.length ? <Links links={card.links} /> : null;
}

/**
 * Its plan while it's on it: how far along, as a bar of one piece per step,
 * then the steps on a thin rail with the thinking mark at the one it's on.
 * Folded, only that one. Over (finished, or left behind), it's a quiet line
 * that opens on its steps.
 */
function PlanCard({ title, steps, at, live, paused, over }: { title: string; steps: string[]; at: number; live: boolean; paused: boolean; over: boolean }) {
  const t = useTranslations("agentCard");
  const done = over ? steps.length : Math.min(at, steps.length);
  const finished = done === steps.length;
  const going = live && !finished;
  const [chosen, setChosen] = useState<{ going: boolean; open: boolean } | null>(null);
  // Open while it's going, a line once it's over; what you chose holds until that changes.
  const open = chosen?.going === going ? chosen.open : going;
  const toggle = () => setChosen({ going, open: !open });
  const chevron = <ChevronDown className={cn("size-3.5 shrink-0 text-faint transition-transform duration-200", open && "rotate-180")} />;

  const list = (
    <ol className="flex flex-col">
      {steps.map((step, index) => {
        const state = index < done ? "done" : index === done && going ? "now" : "later";
        return (
          <li key={`${index}:${step}`} aria-current={state === "now" ? "step" : undefined} className="relative flex items-start gap-[11px] pb-3 text-[14px] leading-5 last:pb-0">
            {/* The rail, down to the next step's mark. */}
            {index < steps.length - 1 && (
              <span aria-hidden className={cn("absolute bottom-px start-[7.5px] top-[21px] w-px transition-colors duration-500", index < done ? "bg-border-strong" : "bg-border")} />
            )}
            <span className="mt-0.5 flex shrink-0 text-foreground">
              <Mark state={state} turning={!paused} />
            </span>
            <span
              className={cn(
                "min-w-0 break-words transition-colors duration-300",
                state === "done" ? "text-muted-foreground" : state === "now" ? "font-medium text-foreground" : "text-faint",
              )}
            >
              {step}
            </span>
          </li>
        );
      })}
    </ol>
  );

  if (!going) {
    return (
      <div className="mt-1 max-w-[400px]">
        <button type="button" aria-expanded={open} onClick={toggle} className="flex min-h-7 max-w-full cursor-pointer items-center gap-[11px] text-start text-[14px] leading-5 text-muted-foreground transition-colors hover:text-foreground">
          <Mark state={finished ? "done" : "later"} />
          <span className="min-w-0 truncate">{title}</span>
          <span className="shrink-0 text-[12.5px] tabular-nums text-faint">
            {finished ? t("steps", { count: steps.length }) : t("stoppedAt", { step: done + 1, total: steps.length })}
          </span>
          {chevron}
        </button>
        <Fold open={open}>
          <div className="pt-2">{list}</div>
        </Fold>
      </div>
    );
  }

  return (
    <div className="squircle mb-1.5 mt-1.5 max-w-[400px] rounded-[18px] border border-border bg-foreground/[0.025] px-4 pb-[15px] pt-[13px]">
      <button type="button" aria-expanded={open} onClick={toggle} className="flex w-full cursor-pointer items-center gap-2.5 text-start">
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-5 text-foreground">{title}</span>
        <span className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground">{t("progress", { done: done + 1, total: steps.length })}</span>
        {chevron}
      </button>
      <span className="mt-3 flex gap-1" aria-hidden>
        {steps.map((step, index) => (
          <span key={`${index}:${step}`} className="h-[3px] flex-1 overflow-hidden rounded-full bg-border-strong">
            <span
              className="block h-full rounded-full bg-foreground transition-[width] duration-500 ease-out"
              style={{ width: index < done ? "100%" : index === done ? "30%" : 0 }}
            />
          </span>
        ))}
      </span>
      <Fold open={open}>
        <div className="pt-[15px]">{list}</div>
      </Fold>
      <Fold open={!open}>
        <span className="flex items-center gap-2.5 pt-3 text-[13.5px] leading-5 text-foreground">
          <Mark state="now" turning={!paused} />
          {paused ? <span className="min-w-0 truncate text-muted-foreground">{steps[done]}</span> : <Sheen className="truncate">{steps[done]}</Sheen>}
        </span>
      </Fold>
    </div>
  );
}

/** A step's mark: a tick in a ring once done, the thinking mark while it's on it (a whole ring while it waits), a dashed ring still to come. */
function Mark({ state, turning = true }: { state: "done" | "now" | "later"; turning?: boolean }) {
  if (state === "now" && turning) return <Comet />;
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={cn("size-4 shrink-0", state === "done" ? "text-muted-foreground" : state === "now" ? "text-foreground" : "text-faint")}>
      {state === "done" ? (
        <>
          <circle cx="8" cy="8" r="7" strokeWidth="1.2" className="stroke-border-strong" />
          <path d="M5 8.2 7 10.2 11.1 5.9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeDasharray={state === "later" ? "1.6 2.8" : undefined} />
      )}
    </svg>
  );
}

/**
 * In a channel, a question's answers under it, for whoever knows. Pressed, one
 * goes back as a reply, so the card shows what was picked, the rest faded
 * (written instead, it's a chip of its own). A question it has since moved on
 * from keeps its answers, quietly, with nothing to press.
 */
function Answers({ options, answer, onAnswer }: { options: string[]; answer?: string; onAnswer?: (answer: string) => void }) {
  const answered = answer !== undefined;
  const written = answer && !options.includes(answer) ? answer : null;
  if (!options.length && !written) return null;
  if (!answered && onAnswer) {
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map((option, index) => (
          <Pick key={option} look={index ? "muted" : "first"} onClick={() => onAnswer(option)}>
            {option}
          </Pick>
        ))}
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {[...options, ...(written ? [written] : [])].map((option) => {
        const picked = answered && answer === option;
        return (
          <span
            key={option}
            className={cn(
              "squircle inline-flex min-h-[34px] max-w-full items-center gap-1.5 rounded-[12px] bg-muted px-3.5 text-[13.5px] font-medium",
              picked ? "text-foreground" : answered ? "text-foreground opacity-40" : "text-muted-foreground",
            )}
          >
            {picked && <Check className="-ms-0.5 size-3.5 shrink-0" strokeWidth={2.25} />}
            <span className="truncate">{option}</span>
          </span>
        );
      })}
    </div>
  );
}

const isPullRequest = (url: string) => /\/(pull|pull-requests|merge_requests)\/\d+/.test(url);

/** Where to see what it got done, under its words. */
function Links({ links }: { links: AgentLink[] }) {
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {links.map((link) => {
        const Icon = isPullRequest(link.url) ? GitPullRequest : ExternalLink;
        return (
          <a
            key={link.url}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="squircle inline-flex h-8 max-w-full items-center gap-2 rounded-[11px] bg-muted pe-3 ps-2.5 text-[13.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.12]"
          >
            <Icon className="size-[15px] shrink-0 text-muted-foreground" />
            <span className="truncate">{link.label}</span>
          </a>
        );
      })}
    </div>
  );
}
