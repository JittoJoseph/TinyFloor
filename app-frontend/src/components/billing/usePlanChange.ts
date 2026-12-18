"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { api, ApiError, type OfficeBilling, type PlanId } from "web-shared/lib/api";
import { openCheckout, openPortal, waitForPlan } from "@/lib/checkout";
import { track } from "web-shared/lib/analytics";

type Paid = Exclude<PlanId, "free">;

/**
 * Everything that changes an office's plan, for Plan and billing and the
 * Invite panel alike: buying (Creem's checkout over the page), changing a
 * paid plan's size (charged to the card on file), cancelling and keeping a
 * plan, and Creem's portal for the card and invoices.
 * The plan itself only changes when the API says so; `onChanged` hears it.
 * `from` says where a checkout was opened, in analytics.
 */
export function usePlanChange(officeId: string | undefined, onChanged: (billing?: OfficeBilling) => Promise<void> | void, from: string) {
  const t = useTranslations("billing");
  const locale = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<"now" | "slow" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const explain = (problem: unknown) => {
    if (problem instanceof ApiError && problem.code === "has_subscription") return t("errors.hasSubscription");
    if (problem instanceof ApiError && problem.code === "not_payer") return t("errors.notPayer");
    if (problem instanceof ApiError && problem.code === "charge_failed") return t("errors.chargeFailed");
    if (problem instanceof ApiError && problem.code === "past_due") return t("errors.pastDue");
    if (problem instanceof ApiError && problem.code === "too_small") return t("errors.tooSmall");
    return t("errors.failed");
  };

  const run = async (key: string, action: (office: string) => Promise<void>) => {
    if (!officeId || busy) return false;
    setBusy(key);
    setError(null);
    try {
      await action(officeId);
      return true;
    } catch (problem) {
      if (!(problem instanceof Cancelled)) setError(explain(problem));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const dark = () => document.documentElement.classList.contains("dark");

  return {
    busy,
    waiting,
    error,
    clearError: () => setError(null),
    /** A free (or trial) office buys a plan. Resolves true once it's paid for. */
    buy: (plan: Paid, before?: () => void, seats?: number) =>
      run(plan, async (office) => {
        const { checkoutId, url } = await api.checkout(office, plan, seats);
        before?.();
        const paid = await openCheckout({ url, locale, dark: dark(), from });
        if (!paid) throw new Cancelled();
        setWaiting("now");
        const landed = await waitForPlan(office, checkoutId, (now) => now === plan);
        setWaiting(landed ? null : "slow");
        await onChanged();
      }),
    /** A paying office moves to another size; resolves true once it has. */
    resize: (seats: number) =>
      run("size", async (office) => {
        await onChanged(await api.resize(office, seats));
        track("plan_resized", { seats });
      }),
    cancel: () =>
      run("cancel", async (office) => {
        onChanged(await api.cancelPlan(office));
        track("plan_cancelled");
      }),
    resume: () =>
      run("resume", async (office) => {
        onChanged(await api.resumePlan(office));
        track("plan_resumed");
      }),
    portal: (key = "portal") => run(key, (office) => openPortal(office)),
  };
}

/** Closing the checkout without paying: not an error, just nothing to do. */
class Cancelled extends Error {}
