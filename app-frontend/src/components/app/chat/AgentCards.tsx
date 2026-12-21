"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { AgentCard } from "shared-protocol/chat";
import { ArrowUpRight, Check, ChevronDown, LoaderCircle } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Sheen } from "@/components/agents/AgentState";
import { plainMessage } from "shared-protocol/chatFormat";

/**
 * An agent's card under its words (shared-protocol chat.ts AgentCard): its
 * plan, ticking itself off; a question with answers to press; or what it got
 * done, with where to see it. `working`: the agent is running now, so the
 * step it's on turns; `onAnswer` presses an answer (nothing to press once
 * the question has one).
 */
export function AgentCardView({ card, title, working, onAnswer }: { card: AgentCard; title: string; working: boolean; onAnswer?: (answer: string) => void }) {
  if (card.kind === "plan") return <PlanCard title={plainMessage(title).trim()} steps={card.steps} at={card.at} working={working} />;
  if (card.kind === "ask") return <Answers options={card.options} answer={card.answer} onAnswer={onAnswer} />;
  return <ResultCard card={card} />;
}

/** The shell every agent card shares, so a plan, a result and a question line up in a conversation. */
const SHELL = "squircle mt-2 w-[24rem] max-w-full rounded-[18px] border border-border bg-card";

/**
 * Its plan: how far along it is, as a bar of one piece per step, then the
 * steps on a rail, the one it's on lit. Finished, it folds to one line (it
 * was finished before you looked), and opens again on a press.
 */
function PlanCard({ title, steps, at, working }: { title: string; steps: string[]; at: number; working: boolean }) {
  const t = useTranslations("agentCard");
  const done = Math.min(at, steps.length);
  const finished = done === steps.length;
  const [open, setOpen] = useState(!finished);
  const shown = open || !finished;

  return (
    <div className={cn(SHELL, "mt-1.5")}>
      {finished ? (
        <button
          type="button"
          aria-expanded={shown}
          onClick={() => setOpen((now) => !now)}
          className="squircle flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-[18px] px-3.5 text-start transition-colors hover:bg-foreground/[0.03]"
        >
          <Mark state="done" />
          <span className="min-w-0 truncate text-[13.5px] font-semibold text-foreground">{title}</span>
          <span className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground">{t("doneSteps", { count: steps.length })}</span>
          <ChevronDown className={cn("ms-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200", shown && "rotate-180")} />
        </button>
      ) : (
        <div className="px-3.5 pb-2 pt-3">
          <div className="flex items-baseline gap-3">
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-foreground">{title}</span>
            <span className="shrink-0 text-[12.5px] tabular-nums text-muted-foreground">{t("progress", { done, total: steps.length })}</span>
          </div>
          <span className="mt-2.5 flex gap-1" aria-hidden>
            {steps.map((step, index) => (
              <span
                key={`${index}:${step}`}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors duration-500",
                  index < done ? "bg-foreground/70" : index === done ? "bg-foreground/30" : "bg-foreground/10",
                )}
              />
            ))}
          </span>
        </div>
      )}
      {shown && (
        <ol className={cn("flex flex-col px-1.5 pb-1.5", finished && "pt-0")}>
          {steps.map((step, index) => {
            const state = index < done ? "done" : index === done ? "now" : "later";
            return (
              <li
                key={`${index}:${step}`}
                aria-current={state === "now" ? "step" : undefined}
                className={cn(
                  "squircle relative flex items-start gap-2.5 rounded-[12px] px-2 py-[7px] text-[13.5px] leading-5 transition-colors duration-300",
                  state === "now" && "bg-muted",
                )}
              >
                {/* The rail, down to the next step's mark. */}
                {index < steps.length - 1 && (
                  <span aria-hidden className={cn("absolute start-[15.5px] top-[29px] -bottom-[5px] w-px", index < done ? "bg-foreground/25" : "bg-border")} />
                )}
                <span className="mt-0.5 flex shrink-0">
                  <Mark state={state} working={working} />
                </span>
                <span
                  className={cn(
                    "min-w-0 break-words",
                    state === "done" && "text-muted-foreground",
                    state === "now" && "font-medium text-foreground",
                    state === "later" && "text-muted-foreground",
                  )}
                >
                  {state === "now" && working ? <Sheen>{step}</Sheen> : step}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/** A step's mark: filled with a tick once done, turning while it's on it, an empty ring still to come. */
function Mark({ state, working = false }: { state: "done" | "now" | "later"; working?: boolean }) {
  if (state === "done")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-foreground/75 text-background">
        <Check className="size-2.5" strokeWidth={3} />
      </span>
    );
  if (state === "now")
    return working ? (
      <LoaderCircle className="size-4 animate-spin text-foreground" />
    ) : (
      <span className="flex size-4 items-center justify-center rounded-full border-[1.5px] border-foreground">
        <span className="size-1.5 rounded-full bg-foreground" />
      </span>
    );
  return <span className="size-4 rounded-full border-[1.5px] border-foreground/20" />;
}

/**
 * Its answers to press, under the question. Pressed, the one picked stays
 * in ink with a tick, the rest fade. A question it has since moved on from
 * (it asked again) keeps its answers, quietly, with nothing to press.
 */
function Answers({ options, answer, onAnswer }: { options: string[]; answer?: string; onAnswer?: (answer: string) => void }) {
  const t = useTranslations("agentCard");
  const answered = answer !== undefined;
  const live = !answered && !!onAnswer;
  if (!options.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {options.map((option) => {
        const picked = answered && answer === option;
        return (
          <button
            key={option}
            type="button"
            disabled={!live}
            onClick={() => onAnswer?.(option)}
            className={cn(
              "squircle inline-flex h-8 items-center gap-1.5 rounded-[12px] border px-3 text-[13px] transition-[background-color,opacity,transform] duration-200",
              picked ? "border-foreground bg-foreground font-medium text-background" : "border-border bg-card text-foreground",
              live && "cursor-pointer hover:bg-muted active:scale-[0.97]",
              answered && !picked && "opacity-45",
              !answered && !live && "text-muted-foreground",
            )}
          >
            {picked && <Check className="-ms-0.5 size-3.5" strokeWidth={2.5} />}
            {option}
          </button>
        );
      })}
      {live && <span className="ps-1.5 text-[12.5px] text-muted-foreground">{t("orWrite")}</span>}
    </div>
  );
}

function ResultCard({ card }: { card: Extract<AgentCard, { kind: "result" }> }) {
  const t = useTranslations("agentCard");
  const minutes = card.took !== undefined ? Math.round(card.took / 60_000) : null;
  const took =
    minutes === null ? null : minutes < 1 ? t("underMinute") : minutes < 60 ? t("minutes", { count: minutes }) : t("hours", { count: Math.round(minutes / 6) / 10 });
  const meta = [card.steps ? t("steps", { count: card.steps }) : null, took].filter(Boolean).join(" · ");
  return (
    <div className={cn(SHELL, "p-3.5")}>
      <div className="flex items-center gap-3">
        <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-muted text-foreground">
          <Check className="size-[18px]" strokeWidth={2.25} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[14px] font-semibold text-foreground">{card.title}</p>
          {meta && <p className="mt-0.5 text-[12.5px] tabular-nums text-muted-foreground">{meta}</p>}
        </div>
      </div>
      {!!card.links?.length && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {card.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="squircle inline-flex h-8 max-w-full items-center gap-1 rounded-[11px] bg-muted px-3 text-[13px] text-foreground transition-colors hover:bg-foreground/[0.09]"
            >
              <span className="truncate">{link.label}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
