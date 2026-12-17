"use client";

import { useFormatter, useTranslations } from "next-intl";
import { VideoOff, Zap } from "web-shared/components/ui/icons";
import { useMeetingUsage } from "@/lib/meetings";
import { usePlans } from "web-shared/lib/billing";
import { cn } from "web-shared/lib/utils";
import { usePlace } from "@/components/app/place";
import { useOpenPlans } from "@/components/billing/openPlans";

/** Admins of an office where plans are sold go to its plans, about the hours. */
function useMoreHours(): (() => void) | null {
  const open = useOpenPlans();
  return open ? () => open("hours") : null;
}

function useHours() {
  const format = useFormatter();
  return (seconds: number) => format.number(seconds / 3600, { maximumFractionDigits: seconds < 36_000 ? 1 : 0 });
}

/**
 * Meeting hours are fair use, not a meter (docs/costs.md): nothing is shown
 * while there are hours left. Once they're used, one line says so, with the
 * way to more for an admin. In the lobby, the day's.
 */
export function MeetingUsageLine({ className }: { className?: string }) {
  const t = useTranslations("meetings.usage");
  const format = useFormatter();
  const place = usePlace();
  const plans = usePlans();
  const usage = useMeetingUsage();
  const hours = useHours();
  const more = useMoreHours();
  const lobby = place.kind === "lobby";

  if (!usage || usage.allowance === null || !usage.paused) return null;
  const resets = format.dateTime(usage.resetsAt, { month: "short", day: "numeric" });
  const planId = place.kind === "office" ? place.plan : null;
  const top = !!plans && plans.plans[plans.plans.length - 1]?.id === planId;

  return (
    <section className={cn("flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-muted-foreground", className)}>
      <span>{usage.period === "day" ? t("today") : t("month")}</span>
      <span className="font-medium tabular-nums text-foreground">
        {hours(usage.allowance)} {t("of", { allowance: hours(usage.allowance) })}
      </span>
      <span className="h-1 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span className="block h-full w-full rounded-full bg-destructive" />
      </span>
      <span className="text-destructive">{usage.period === "day" ? t("pausedToday") : t("pausedMonth", { date: resets })}</span>
      {more && !top && (
        <button
          type="button"
          onClick={more}
          className="squircle ms-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[12px] bg-foreground px-3 text-[12.5px] font-medium text-background transition-colors hover:bg-foreground/85"
        >
          <Zap className="size-3.5" />
          {t("more")}
        </button>
      )}
      {!more && !lobby && <span className="ms-auto text-faint">{t("askAdmin")}</span>}
    </section>
  );
}

/** The hours are used: meetings are voice only until they reset. Says so once, quietly. */
export function VideoPausedNote({ compact = false, className }: { compact?: boolean; className?: string }) {
  const t = useTranslations("meetings.hours");
  const format = useFormatter();
  const usage = useMeetingUsage();
  const more = useMoreHours();
  if (!usage?.paused) return null;
  const until = format.dateTime(usage.resetsAt, { month: "short", day: "numeric" });
  const body = usage.period === "day" ? t("pausedToday") : t("pausedMonth", { date: until });
  return (
    <div
      role="status"
      className={cn(
        "squircle flex items-center gap-2.5 border border-border bg-card text-[12.5px] text-muted-foreground",
        compact ? "min-h-9 rounded-[14px] px-3.5 py-1.5" : "min-h-10 rounded-[16px] px-4 py-2",
        className,
      )}
    >
      <VideoOff className="size-3.5 shrink-0 text-faint" aria-hidden />
      <span className="min-w-0">
        <span className="font-medium text-foreground">{t("paused")}</span> · {body}
      </span>
      {more && (
        <button
          type="button"
          onClick={more}
          className="shrink-0 cursor-pointer font-medium text-foreground underline-offset-2 hover:underline"
        >
          {t("more")}
        </button>
      )}
    </div>
  );
}
