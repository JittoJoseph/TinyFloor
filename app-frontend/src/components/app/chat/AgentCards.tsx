"use client";

import { useTranslations } from "next-intl";
import type { AgentCard } from "shared-protocol/chat";
import { ArrowUpRight, Check, LoaderCircle } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Sheen } from "@/components/agents/AgentState";

/**
 * An agent's card under its words (shared-protocol chat.ts AgentCard): its
 * plan, ticking itself off; a question with answers to press; or what it got
 * done, with where to see it. `working`: the agent is running now, so the
 * step it's on turns; `onAnswer` presses an answer (nothing to press once
 * the question has one).
 */
export function AgentCardView({ card, working, onAnswer }: { card: AgentCard; working: boolean; onAnswer?: (answer: string) => void }) {
  if (card.kind === "plan") return <PlanCard steps={card.steps} at={card.at} working={working} />;
  if (card.kind === "ask") return <Answers options={card.options} answer={card.answer} onAnswer={onAnswer} />;
  return <ResultCard card={card} />;
}

function PlanCard({ steps, at, working }: { steps: string[]; at: number; working: boolean }) {
  const t = useTranslations("agentCard");
  const left = Math.max(0, steps.length - at);
  return (
    <div className="squircle mt-1.5 w-[22rem] max-w-full rounded-[18px] border border-border bg-card p-1.5">
      <p className="flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-muted-foreground">
        {left ? <LoaderCircle className={cn("size-3.5", working && "animate-spin")} /> : <Check className="size-3.5" />}
        {left ? t("left", { left, total: steps.length }) : t("allDone")}
      </p>
      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const state = index < at ? "done" : index === at ? "now" : "later";
          return (
            <li
              key={`${index}:${step}`}
              aria-current={state === "now" ? "step" : undefined}
              className={cn(
                "squircle flex min-h-8 items-center gap-2.5 rounded-[11px] px-2.5 py-1 text-[13.5px] leading-5 transition-colors duration-300",
                state === "now" && "bg-muted",
                state === "later" && "text-muted-foreground",
              )}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {state === "done" ? (
                  <Check className="size-3.5 text-muted-foreground" />
                ) : state === "now" && working ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <span className="size-3 rounded-full border border-foreground/25" />
                )}
              </span>
              <span className={cn("min-w-0 break-words", state === "done" && "text-muted-foreground line-through decoration-foreground/25")}>
                {state === "now" && working ? <Sheen>{step}</Sheen> : step}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Answers({ options, answer, onAnswer }: { options: string[]; answer?: string; onAnswer?: (answer: string) => void }) {
  const t = useTranslations("agentCard");
  const answered = answer !== undefined;
  if (!options.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {options.map((option) => {
        const picked = answered && answer === option;
        return (
          <button
            key={option}
            type="button"
            disabled={answered || !onAnswer}
            onClick={() => onAnswer?.(option)}
            className={cn(
              "squircle h-8 rounded-[12px] border px-3 text-[13px] transition-[background-color,opacity,transform] duration-200",
              picked ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground",
              !answered && onAnswer && "cursor-pointer hover:bg-muted active:scale-[0.97]",
              answered && !picked && "opacity-40",
            )}
          >
            {option}
          </button>
        );
      })}
      {!answered && onAnswer && <span className="px-1 text-[12.5px] text-muted-foreground">{t("orWrite")}</span>}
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
    <div className="squircle mt-1.5 w-[24rem] max-w-full rounded-[18px] border border-border bg-card p-3">
      <div className="flex items-center gap-2.5">
        <span className="squircle flex size-8 shrink-0 items-center justify-center rounded-[11px] bg-muted">
          <Check className="size-4" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[14px] font-semibold text-foreground">{card.title}</p>
          {meta && <p className="text-[12.5px] tabular-nums text-muted-foreground">{meta}</p>}
        </div>
      </div>
      {!!card.links?.length && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {card.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="squircle inline-flex h-7 max-w-full items-center gap-1 rounded-[10px] bg-muted px-2.5 text-[12.5px] text-foreground transition-colors hover:bg-foreground/[0.09]"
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
