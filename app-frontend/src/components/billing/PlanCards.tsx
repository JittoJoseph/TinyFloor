"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, Minus, Plus } from "web-shared/components/ui/icons";
import type { Plan, PlanId, PlanSize } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";

/** Plan names stay in English everywhere, like on the pricing page. */
export const PLAN_NAMES: Record<PlanId, string> = { free: "Free", pro: "Pro" };

/** The one paid plan (docs/pricing.md), from the catalog. */
export const paidPlan = (plans: Plan[]) => plans.find((plan) => plan.price !== null);

/**
 * What Pro gives, as short lines: only what's different, since the office
 * already knows what it has. When an office is made with Pro, and, compact
 * (two columns of small lines), in the plan settings beside the way to keep it.
 */
export function PlanIncludes({ plans, className, compact }: { plans: Plan[]; className?: string; compact?: boolean }) {
  const t = useTranslations("billing.offer");
  if (!paidPlan(plans)) return null;
  // No hours, no counts: what the team gets, not what it's allowed (docs/costs.md).
  const items = [t("wholeTeam"), t("meetings"), t("history"), t("support")];
  if (compact)
    return (
      <ul className={cn("grid gap-x-4 gap-y-2 text-[12.5px] text-muted-foreground sm:grid-cols-2", className)}>
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2">
            <Check className="mt-[2px] size-3.5 shrink-0 text-foreground" strokeWidth={2.5} />
            {item}
          </li>
        ))}
      </ul>
    );
  return (
    <div className={className}>
      <ul className="space-y-2.5 text-[13.5px] text-foreground">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full bg-foreground text-background">
              <Check className="size-3" strokeWidth={3} />
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The office's size, a step of 5 at a time: Pro is one price for the team, and
 * the size is the small print, so it's a stepper beside a line of text, not a
 * row of prices. A step down that leaves someone without a seat can't be taken.
 * `children` is the line on its left.
 */
export function SizePicker({
  sizes,
  value,
  members,
  disabled,
  onPick,
  children,
  className,
}: {
  sizes: PlanSize[];
  value: number;
  members: number;
  disabled?: boolean;
  onPick: (seats: number) => void;
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations("billing.page");
  const at = sizes.findIndex((size) => size.seats === value);
  const down = at > 0 ? sizes[at - 1] : null;
  const up = at >= 0 && at < sizes.length - 1 ? sizes[at + 1] : null;
  const tooSmall = !!down && down.seats < members;
  const step = "grid size-8 cursor-pointer place-items-center text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-35 disabled:hover:text-muted-foreground";
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="min-w-0 text-[13px] text-foreground">{children}</div>
      <div role="group" aria-label={t("size")} className="flex shrink-0 items-center rounded-full border border-border">
        <button
          type="button"
          aria-label={t("removeSeats")}
          title={tooSmall ? t("tooSmall", { members }) : undefined}
          disabled={disabled || !down || tooSmall}
          onClick={() => down && onPick(down.seats)}
          className={step}
        >
          <Minus className="size-3.5" />
        </button>
        <span className="min-w-7 text-center text-[13px] font-medium tabular-nums text-foreground">{value}</span>
        <button type="button" aria-label={t("addSeats")} disabled={disabled || !up} onClick={() => up && onPick(up.seats)} className={step}>
          <Plus className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
