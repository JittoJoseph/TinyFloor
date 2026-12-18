"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check } from "web-shared/components/ui/icons";
import type { Plan, PlanId, PlanSize } from "web-shared/lib/api";
import { dollars } from "web-shared/lib/billing";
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
 * A price a month, the figure large and the rest of the phrase quiet ("$49 a month"), from the
 * same translated phrase as everywhere else, so the words stay in each language's own order.
 */
export function MonthlyPrice({ cents, className }: { cents: number; className?: string }) {
  const t = useTranslations("billing.page");
  const MARK = "\u0000";
  const [before, after] = t("priceLine", { price: MARK }).split(MARK);
  return (
    <p className={cn("whitespace-nowrap text-[13px] text-muted-foreground", className)}>
      {before}
      <span dir="ltr" className="text-[24px] font-semibold tabular-nums tracking-tight text-foreground">
        {dollars(cents)}
      </span>
      {after}
    </p>
  );
}

/**
 * Pro's seats as one row of the plan card: what Pro's price covers, then the extra seats picked
 * from tabs (none, or 5 more at a time for the same few dollars each), with what they add on the
 * right. Steps that would leave someone without a seat aren't offered (the current one always is).
 * Picking only reports the size it makes: the page decides what that does.
 */
export function SeatsRow({
  sizes,
  value,
  members,
  disabled,
  onPick,
}: {
  sizes: PlanSize[];
  value: number;
  members: number;
  disabled?: boolean;
  onPick: (seats: number) => void;
}) {
  const t = useTranslations("billing.page");
  const base = sizes[0];
  const next = sizes[1];
  if (!base || !next) return null;
  const step = next.seats - base.seats;
  const stepPrice = next.price - base.price;
  const current = sizes.find((size) => size.seats === value) ?? base;
  const extra = ((current.seats - base.seats) / step) * stepPrice;
  const offered = sizes.filter((size) => size.seats >= members || size.seats === value);
  const shown = offered.length ? offered : sizes.slice(-1);
  return (
    <div className="px-4 py-4">
      <div className="flex items-baseline justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[13.5px] font-medium text-foreground">{t("extraSeats")}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
            {t("seatsNote", { price: dollars(base.price), seats: base.seats, step, stepPrice: dollars(stepPrice) })}
          </p>
        </div>
        <span dir="ltr" className={cn("shrink-0 text-[13.5px] tabular-nums", extra ? "text-foreground" : "text-muted-foreground")}>
          +{dollars(extra)}
        </span>
      </div>
      <div
        role="group"
        aria-label={t("extraSeats")}
        className="mt-3 grid gap-1 rounded-[12px] bg-foreground/[0.05] p-1"
        style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}
      >
        {shown.map((size) => {
          const on = size.seats === value;
          const more = size.seats - base.seats;
          return (
            <button
              key={size.seats}
              type="button"
              aria-pressed={on}
              disabled={disabled}
              onClick={() => !on && onPick(size.seats)}
              className={cn(
                "squircle h-9 cursor-pointer rounded-[9px] text-[13px] font-medium tabular-nums outline-none transition-[background-color,color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default",
                on ? "bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_1px_var(--color-border)]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {more ? <span dir="ltr">+{more}</span> : t("noExtra")}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The plan card's last row: what it comes to a month, large, with how many people that holds,
 * and the action beside it. `note` is the small print under both.
 */
export function TotalRow({ cents, seats, action, note }: { cents: number; seats: number; action?: ReactNode; note?: ReactNode }) {
  const t = useTranslations("billing.page");
  return (
    <div className="bg-foreground/[0.025] px-4 py-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <p className="text-[12.5px] text-muted-foreground">{t("freeSeats", { seats })}</p>
          <MonthlyPrice cents={cents} className="mt-0.5" />
        </div>
        {action && <div className="ms-auto flex shrink-0 items-center gap-1">{action}</div>}
      </div>
      {note}
    </div>
  );
}
