"use client";

import { useTranslations } from "next-intl";
import { Check } from "web-shared/components/ui/icons";
import type { Plan, PlanId } from "web-shared/lib/api";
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
