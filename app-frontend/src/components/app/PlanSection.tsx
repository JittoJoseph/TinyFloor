"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { AlertCircle, Check, CreditCard, Download, Info, Loader2 } from "web-shared/components/ui/icons";
import { api, type BillingDetails, type OfficeBilling, type Payment, type SizeQuote } from "web-shared/lib/api";
import { dollars, sizeFor, usePlans } from "web-shared/lib/billing";
import { FOUNDING, foundingOpen } from "web-shared/lib/founding";
import { Dialog } from "@/components/ui/Dialog";
import { PlansSoon } from "@/components/ui/PlansSoon";
import { PLAN_NAMES, PlanIncludes, SizePicker, paidPlan } from "@/components/billing/PlanCards";
import { usePlanChange } from "@/components/billing/usePlanChange";
import { cn } from "web-shared/lib/utils";
import { Bone } from "./HomeSkeletons";
import { useOfficeMaybe } from "./OfficeShell";
import { Group } from "./SettingsView";
import { Logo } from "web-shared/components/app/Logo";
import { SUPPORT_EMAIL } from "web-shared/lib/site";
import { dmChannelId } from "shared-protocol/chat";
import { useAuthIfAny } from "@/contexts/AuthContext";
import { useRouter } from "@/lib/i18n/navigation";
import { officeChatPath } from "@/lib/links";
import { Avatar } from "@/components/character/Avatar";
import type { Member } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";

const DAY = 24 * 60 * 60 * 1000;
type Asking = "cancel" | "downgrade" | null;

/**
 * An office's plan and billing (docs/pricing.md). A trial, and a trial that
 * has ended with nothing chosen since, read as being on Pro with billing to
 * add: Pro's button updates billing, Free's downgrades. Once Free is chosen
 * it's the plan, and Pro is an upgrade. A subscribed office sees its plan,
 * card and invoices instead. Words are kept to what's needed to decide;
 * anything that needs doing (a failed card, a plan ending) comes first.
 */
export function PlanSection() {
  const t = useTranslations("billing");
  const tp = useTranslations("billing.page");
  const tc = useTranslations("common");
  const tpeople = useTranslations("office.people");
  const troles = useTranslations("office.roles");
  const router = useRouter();
  const me = useAuthIfAny()?.user?.id;
  const format = useFormatter();
  const context = useOfficeMaybe();
  const catalog = usePlans();
  const [billing, setBilling] = useState<OfficeBilling | null>(null);
  // Whether the office's billing has answered (or failed): until then the page shows its shape, not a guess.
  const [billingRead, setBillingRead] = useState(false);
  const [details, setDetails] = useState<BillingDetails | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [downgrading, setDowngrading] = useState(false);
  // The size an office that hasn't subscribed picks before paying: until it picks, the smallest with a seat for everyone.
  const [picked, setPicked] = useState<number | null>(null);
  // A paying office's move to another size, asked before it's made: what it costs, from the API.
  const [resizing, setResizing] = useState<{ seats: number; quote: SizeQuote | null } | null>(null);
  // Read once: the trial's days don't need to tick while the page is open.
  const [now] = useState(() => Date.now());

  const office = context?.office;
  const admin = office?.role === "admin";
  const on = !!catalog?.billing;
  const officeId = office?.id;

  const reloadDetails = useCallback(async () => {
    if (!officeId) return;
    const found = await api.billingDetails(officeId).catch(() => null);
    if (found) setDetails(found);
  }, [officeId]);

  const change = usePlanChange(
    officeId,
    async (next) => {
      if (next) setBilling(next);
      else if (officeId) {
        const found = await api.billing(officeId).catch(() => null);
        if (found) setBilling(found);
      }
      setAsking(null);
      await Promise.all([context?.refresh(), reloadDetails()]);
    },
    "billing",
  );

  useEffect(() => {
    if (!officeId || !admin || !on) return;
    let cancelled = false;
    api
      .billing(officeId)
      .then(
        (found) => !cancelled && setBilling(found),
        () => {},
      )
      .finally(() => !cancelled && setBillingRead(true));
    api.billingDetails(officeId).then(
      (found) => !cancelled && setDetails(found),
      () => !cancelled && setDetails({ nextCharge: null, card: null, history: [] }),
    );
    return () => {
      cancelled = true;
    };
  }, [officeId, admin, on]);

  if (!context || !office) return null;
  // The plan list, and for its admins the office's billing: drawn once both are in, so it never shows one plan then another.
  if (!catalog || (admin && catalog.billing && !billingRead)) return <PlanSkeleton />;
  const plans = catalog.plans;
  const pro = paidPlan(plans);
  const freeSeats = plans.find((plan) => plan.price === null)?.seats ?? 3;
  const members = billing?.members ?? office.members;
  const sub = billing?.subscription ?? null;
  const sizes = catalog.sizes ?? [];
  const chosen = sizes.find((size) => size.seats === picked) ?? sizeFor(sizes, members) ?? sizes[sizes.length - 1] ?? null;
  // Members don't read billing: the office says whether a trial runs or has ended.
  const trial = billing ? billing.trial : office.trialEndsAt ? { plan: "pro" as const, endsAt: office.trialEndsAt } : null;
  const trialEndedAt = billing ? billing.trialEndedAt : (office.trialEndedAt ?? null);
  const manage = on && admin;
  const busy = change.busy;
  const date = (at: number) =>
    format.dateTime(new Date(at), {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  const shortDate = (at: number) => format.dateTime(new Date(at), { day: "numeric", month: "short" });
  const money = (amount: number, currency: string) => format.number(amount / 100, { style: "currency", currency });

  // A trial that ended with nothing chosen: still Pro to them, with billing to add.
  const unpaid = !sub && office.plan === "free" && !!trialEndedAt;
  const onPro = !!sub || !!trial || unpaid || office.plan !== "free";
  const grace = billing?.graceEndsAt ?? office.graceEndsAt ?? null;
  const trialDays = catalog?.trialDays || 14;
  const daysLeft = trial ? Math.max(0, Math.ceil((trial.endsAt - now) / DAY)) : 0;

  const people = context.overview.members;
  const message = (id: string) => me && router.push(officeChatPath(office.id, dmChannelId(me, id)));
  // Only the account that pays can open Creem's portal (the card, the invoices): another admin is pointed to them.
  const youPay = !sub?.payer || sub.payer === me;
  const payer = youPay ? null : (people.find((one) => one.id === sub?.payer) ?? null);

  const downgrade = async () => {
    setDowngrading(true);
    try {
      setBilling(await api.stayOnFree(office.id));
      track("plan_downgraded");
      setAsking(null);
      await context.refresh();
    } finally {
      setDowngrading(false);
    }
  };

  // Only what needs doing gets a notice.
  const notice = ((): {
    tone: "brand" | "alert";
    title: string;
    body: string;
    action: ReactNode;
  } | null => {
    if (!manage) return null;
    if (sub?.status === "past_due") {
      return {
        tone: "alert",
        title: tp("notice.pastDueTitle"),
        body: youPay ? tp("notice.pastDueBody") : payer ? tp("notice.pastDueOther", { name: payer.displayName }) : tp("notice.pastDueGone"),
        action: youPay ? (
          <SolidButton small busy={busy === "card"} disabled={!!busy} onClick={() => change.portal("card")}>
            {tp("updateCard")}
          </SolidButton>
        ) : payer ? (
          <SolidButton small busy={false} disabled={false} onClick={() => message(payer.id)}>
            {tp("messageName", { name: firstName(payer.displayName) })}
          </SolidButton>
        ) : (
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            dir="ltr"
            className="inline-flex h-8 items-center rounded-full bg-foreground px-3.5 text-[12.5px] font-medium text-background hover:bg-foreground/85"
          >
            {SUPPORT_EMAIL}
          </a>
        ),
      };
    }
    if (sub?.endsAt) {
      return {
        tone: "brand",
        title: tp("notice.endingTitle", { date: date(sub.endsAt) }),
        body: tp("notice.endingBody", { free: freeSeats }),
        action: (
          <SolidButton small busy={busy === "resume"} disabled={!!busy} onClick={change.resume}>
            {tp("keep")}
          </SolidButton>
        ),
      };
    }
    return null;
  })();

  // One line under the plan's name: where it stands.
  const status = trial
    ? tp("daysLeft", { count: daysLeft })
    : unpaid && trialEndedAt
      ? tp("trialEnded", { date: date(trialEndedAt) })
      : sub
        ? tp("sizeLine", { seats: sub.seats, price: dollars(sub.price) })
        : onPro && pro?.price
          ? tp("priceLine", { price: dollars(pro.price) })
          : tp("freeSeats", { seats: freeSeats });

  // The plan's facts, one a row: who's in it, then the date that matters or what the floor holds.
  const facts: { label: string; value: string }[] = [
    {
      label: tp("members"),
      value: members > office.seats ? String(members) : tp("membersOf", { members, seats: office.seats }),
    },
  ];
  if (trial) facts.push({ label: tp("trialEnds"), value: date(trial.endsAt) });
  else if (sub?.endsAt) facts.push({ label: tp("ends"), value: date(sub.endsAt) });
  else if (sub && details?.nextCharge) {
    facts.push({
      label: tp("nextCharge"),
      value: tp("chargeOn", {
        amount: money(details.nextCharge.amount, details.nextCharge.currency),
        date: shortDate(details.nextCharge.at),
      }),
    });
  } else if (sub?.renewsAt) facts.push({ label: tp("renews"), value: date(sub.renewsAt) });
  else if (!sub && (unpaid || office.plan === "free"))
    facts.push({
      label: tp("floor"),
      value: grace ? tp("floorEveryone", { date: shortDate(grace) }) : tp("floorAtOnce", { seats: office.seats }),
    });

  // What an admin can do about an office that hasn't subscribed: keep Pro (in a trial, or after one), or take it (on Free).
  const offer = manage && !!pro?.price && !sub;
  const offerTitle = trial ? tp("keepTitle") : onPro ? tp("keep") : PLAN_NAMES.pro;
  const offerAction = onPro ? tp("addBilling") : tp("upgrade");

  // Moving a paying office to another size: what it costs is read first, and asked.
  const askSize = (seats: number) => {
    change.clearError();
    setResizing({ seats, quote: null });
    api.sizeQuote(office.id, seats).then(
      (quote) => setResizing((now) => (now?.seats === seats ? { seats, quote } : now)),
      () => setResizing(null),
    );
  };
  const growing = !!resizing && !!sub && resizing.seats > sub.seats;

  return (
    <div>
      {notice && (
        <div className="mb-6">
          <Notice {...notice} />
        </div>
      )}

      {/*
        The plan, in one card: its name and where it stands, the trial as days,
        its facts side by side, then, for an admin of an office that hasn't
        subscribed, the one thing to do about it. No plans side by side: this
        is the office's own plan, not a price list.
      */}
      <Group>
        <div className="px-4 py-3.5">
          <div className="flex items-center gap-3.5">
            <Logo size={36} />
            <div className="min-w-0 flex-1">
              <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[16px] font-semibold leading-tight tracking-tight text-foreground">
                {onPro ? PLAN_NAMES.pro : PLAN_NAMES.free}
                {trial && <Pill tone="brand">{tp("pillTrial")}</Pill>}
                {unpaid && <Pill tone="brand">{tp("pillBilling")}</Pill>}
                {sub?.status === "past_due" && <Pill tone="alert">{tp("pillPastDue")}</Pill>}
                {sub?.endsAt && <Pill>{tp("pillEnding")}</Pill>}
              </h2>
              <p className="mt-0.5 text-[12.5px] text-muted-foreground">{status}</p>
            </div>
          </div>
          {trial && (
            // The trial as days, so how long is left reads at a glance.
            <div className="mt-3.5 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div
                className="h-full rounded-full bg-brand"
                style={{
                  width: `${Math.min(100, Math.max(4, ((trialDays - daysLeft) / trialDays) * 100))}%`,
                }}
              />
            </div>
          )}
        </div>
        {!on && <PlansSoon className="mx-4 mb-3" />}
        <dl className={cn("grid divide-x divide-border rtl:divide-x-reverse", facts.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0 px-4 py-3">
              <dt className="text-[12px] text-muted-foreground">{fact.label}</dt>
              <dd className="mt-0.5 truncate text-[13.5px] font-medium tabular-nums text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
        {change.waiting && (
          <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-foreground">
            {change.waiting === "now" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4 text-ok" />}
            {change.waiting === "now" ? t("settingUp") : t("settingUpSlow")}
          </p>
        )}
        {offer && pro?.price && (
          <div className="bg-foreground/[0.025] px-4 py-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <div className="min-w-[13rem] flex-1">
                <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold text-foreground">
                  {offerTitle}
                  {foundingOpen() && <Pill>{tp("pillFounding")}</Pill>}
                </p>
                <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                  {tp("keepBody", { price: dollars(chosen?.price ?? pro.price), seats: chosen?.seats ?? pro.seats })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {onPro && (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => setAsking("downgrade")}
                    className="h-9 cursor-pointer rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50"
                  >
                    {tp("downgrade")}
                  </button>
                )}
                <SolidButton small busy={busy === "pro"} disabled={!!busy || !!change.waiting} onClick={() => change.buy("pro", undefined, chosen?.seats)}>
                  {offerAction}
                </SolidButton>
              </div>
            </div>
            {sizes.length > 1 && chosen && (
              <SizePicker sizes={sizes} value={chosen.seats} members={members} disabled={!!busy} onPick={setPicked} className="mt-3.5">
                {tp("size")}
              </SizePicker>
            )}
            <PlanIncludes plans={plans} compact className="mt-3.5 border-t border-border pt-3.5" />
            {foundingOpen() && (
              <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
                {tp("founding", {
                  date: format.dateTime(new Date(FOUNDING.until), {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    timeZone: "UTC",
                  }),
                })}
              </p>
            )}
            {change.error && !asking && <p className="mt-3 text-[12.5px] text-destructive">{change.error}</p>}
          </div>
        )}
        {on && !admin && (
          <MemberAsk
            title={trial ? tp("askTrial") : unpaid ? tp("askBilling") : onPro ? tp("askPro") : tp("askUpgrade")}
            body={trial ? tp("askTrialBody", { free: freeSeats }) : unpaid ? tp("askBillingBody") : onPro ? tp("askProBody") : tp("askUpgradeBody")}
            admins={people.filter((one) => one.role === "admin" && one.id !== me)}
            onMessage={message}
            labels={{ admin: troles("admin"), message: tpeople("message"), more: (count) => tp("moreAdmins", { count }) }}
          >
            <p className="mb-2.5 text-[12px] font-medium text-foreground">{onPro ? tp("includedPro") : tp("proAdds")}</p>
            <PlanIncludes plans={plans} compact />
          </MemberAsk>
        )}
      </Group>

      {/* A paying office's size: more seats at once, on the card on file; fewer for less from the renewal. */}
      {manage && sub && !sub.endsAt && sizes.length > 1 && (
        <Group title={tp("size")}>
          <div className="px-4 py-3.5">
            <SizePicker sizes={sizes} value={sub.seats} members={members} disabled={!!busy} onPick={askSize}>
              {tp("sizeLine", { seats: sub.seats, price: dollars(sub.price) })}
            </SizePicker>
            <p className="mt-2.5 text-[12px] leading-relaxed text-muted-foreground">{tp("sizeNote")}</p>
          </div>
        </Group>
      )}

      {/* How the office pays: the card is kept by Creem, and changed there. */}
      {manage && sub && sub.status !== "canceled" && (
        <Group title={tp("payment")}>
          {youPay ? (
            <div className="flex items-center gap-3 px-4 py-3">
              <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-background text-muted-foreground">
                <CreditCard className="size-[17px]" />
              </span>
              <p className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-foreground">{tp("card")}</p>
              <QuietButton busy={busy === "card"} disabled={!!busy} onClick={() => change.portal("card")}>
                {tp("update")}
              </QuietButton>
            </div>
          ) : (
            <div className="flex items-center gap-3 px-4 py-3">
              {payer ? (
                <Avatar id={payer.id} character={payer.character} size={36} />
              ) : (
                <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-border bg-background text-muted-foreground">
                  <CreditCard className="size-[17px]" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium text-foreground">{payer ? tp("paidBy", { name: payer.displayName }) : tp("paidByGone")}</p>
                <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                  {payer ? (
                    tp("paidByBody")
                  ) : (
                    <>
                      {tp("paidByGoneBody")}{" "}
                      <a href={`mailto:${SUPPORT_EMAIL}`} dir="ltr" className="font-medium text-foreground underline-offset-2 hover:underline">
                        {SUPPORT_EMAIL}
                      </a>
                    </>
                  )}
                </p>
              </div>
              {payer && (
                <QuietButton busy={false} disabled={false} onClick={() => message(payer.id)}>
                  {tpeople("message")}
                </QuietButton>
              )}
            </div>
          )}
        </Group>
      )}

      {/* Every payment, newest first; each invoice comes from Creem's portal. */}
      {manage && (sub || (details && details.history.length > 0)) && (
        <Group title={tp("invoices")}>
          {details === null ? (
            <div className="space-y-3 px-4 py-4" aria-busy>
              <Bone className="h-3 w-full" />
              <Bone className="h-3 w-2/3" />
            </div>
          ) : details.history.length === 0 ? (
            <p className="px-4 py-3 text-[13px] text-muted-foreground">{tp("noInvoices")}</p>
          ) : (
            <table className="w-full text-[13px] [&_td:first-child]:ps-4 [&_td:last-child]:pe-3 [&_th:first-child]:ps-4 [&_th:last-child]:pe-3">
              <thead>
                <tr className="border-b border-border text-start text-[12px] text-muted-foreground">
                  <th className="pb-2 pt-3 text-start font-medium">{tp("date")}</th>
                  <th className="pb-2 pt-3 text-start font-medium">{tp("amount")}</th>
                  <th className="pb-2 pt-3 text-start font-medium">{tp("status")}</th>
                  <th className="w-8 pb-2 pt-3">
                    <span className="sr-only">{tp("download")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {details.history.map((payment) => (
                  <tr key={payment.id} className="border-b border-border last:border-b-0">
                    <td className="py-2.5 tabular-nums text-foreground">{date(payment.at)}</td>
                    <td className="py-2.5 tabular-nums text-foreground">{money(payment.amount, payment.currency)}</td>
                    <td className="py-2.5">
                      <PaymentStatus status={payment.status} />
                    </td>
                    <td className="py-1.5 text-end">
                      {payment.invoice && youPay && (
                        <button
                          type="button"
                          aria-label={tp("download")}
                          title={tp("download")}
                          disabled={!!busy}
                          onClick={() => change.portal(`invoice:${payment.id}`)}
                          className="squircle ms-auto flex size-8 cursor-pointer items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                        >
                          {busy === `invoice:${payment.id}` ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Group>
      )}

      {/* For a paying office: the small print (cancelling any time, the refund), and cancelling itself, last and quietly. */}
      {manage && sub && (
        <div className="mt-5 flex flex-col gap-3 px-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] text-muted-foreground">
            {t("offer.assurance")}{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium text-foreground underline-offset-2 hover:underline" dir="ltr">
              {SUPPORT_EMAIL}
            </a>
          </p>
          {sub && !sub.endsAt && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setAsking("cancel")}
              className="h-8 shrink-0 cursor-pointer self-start rounded-full px-3 text-[12.5px] font-medium text-muted-foreground hover:bg-muted hover:text-destructive sm:self-auto"
            >
              {t("cancel")}
            </button>
          )}
        </div>
      )}

      {/*
        Leaving Pro, by cancelling or downgrading, is asked once, plainly: what
        changes for the team, with keeping Pro as the easy answer. Leaving
        stays one click away; nothing is hidden or made hard.
      */}
      <Dialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking === "downgrade" ? tp("downgradeTitle") : t("cancelTitle")}
        description={asking === "cancel" && sub?.renewsAt ? t("cancelWhen", { date: date(sub.renewsAt) }) : undefined}
        closeLabel={tc("close")}
        footer={
          <>
            <button
              type="button"
              disabled={!!busy || downgrading}
              onClick={asking === "downgrade" ? downgrade : change.cancel}
              className="me-auto inline-flex h-10 cursor-pointer items-center gap-2 rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
            >
              {(busy === "cancel" || downgrading) && <Loader2 className="size-4 animate-spin" />}
              {asking === "downgrade" ? tp("downgradeConfirm") : t("cancelAnyway")}
            </button>
            <button
              type="button"
              onClick={() => setAsking(null)}
              className="h-10 cursor-pointer rounded-full bg-foreground px-5 text-[13px] font-medium text-background transition-colors hover:bg-foreground/85"
            >
              {tp("keep")}
            </button>
          </>
        }
      >
        {asking === "downgrade" ? (
          <p className="pb-2 text-[13px] leading-relaxed text-foreground">
            {members > freeSeats ? tp("downgradeOver", { free: freeSeats, members }) : tp("downgradeBody", { free: freeSeats })}
          </p>
        ) : (
          <ul className="space-y-2.5 pb-2 text-[13px] leading-relaxed text-foreground">
            <li className="flex items-start gap-2.5">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-foreground/40" />
              {members > freeSeats ? t("loseSeatsOver", { members, free: freeSeats }) : t("loseSeats", { seats: office.seats, free: freeSeats })}
            </li>
            <li className="flex items-start gap-2.5">
              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-ok" />
              {t("loseNothing")}
            </li>
          </ul>
        )}
        {change.error && <p className="mt-2 text-[12.5px] text-destructive">{change.error}</p>}
      </Dialog>

      {/* Another size, asked once with what it costs: today's charge for growing, the renewal's price for shrinking. */}
      <Dialog
        open={resizing !== null && !!sub}
        onClose={() => setResizing(null)}
        title={
          resizing && sub
            ? growing
              ? tp("growTitle", { count: resizing.seats - sub.seats })
              : tp("shrinkTitle", { count: sub.seats - resizing.seats })
            : ""
        }
        closeLabel={tc("close")}
        footer={
          <>
            <button
              type="button"
              onClick={() => setResizing(null)}
              className="me-auto h-10 cursor-pointer rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {tp("notNow")}
            </button>
            <SolidButton
              small
              busy={busy === "size"}
              disabled={!!busy || !resizing?.quote}
              onClick={async () => {
                if (resizing && (await change.resize(resizing.seats))) setResizing(null);
              }}
            >
              {growing ? tp("addSeats") : tp("removeSeats")}
            </SolidButton>
          </>
        }
      >
        {resizing?.quote ? (
          <p className="pb-2 text-[13px] leading-relaxed text-foreground">
            {growing
              ? `${tp("growBody", { seats: resizing.seats, price: dollars(resizing.quote.price) })} ${
                  resizing.quote.today > 0
                    ? tp("growToday", { amount: money(resizing.quote.today, resizing.quote.currency) })
                    : tp("growPaid")
                }`
              : tp("shrinkBody", {
                  seats: resizing.seats,
                  price: dollars(resizing.quote.price),
                  date: resizing.quote.renewsAt ? shortDate(resizing.quote.renewsAt) : "",
                })}
          </p>
        ) : (
          <div className="space-y-2 pb-2" aria-busy>
            <Bone className="h-3 w-full" />
            <Bone className="h-3 w-2/3" />
          </div>
        )}
        {change.error && <p className="mt-2 text-[12.5px] text-destructive">{change.error}</p>}
      </Dialog>
    </div>
  );
}

/** A first name, for a button: "Message Sam", not "Message Sam Okafor". */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

const ADMINS_SHOWN = 4;

/**
 * For a member: the plan is the admins' to change, so the page says what to
 * ask for and puts the admins right there, a message away. What Pro brings
 * follows, so they know what they're asking for (or what they have).
 */
function MemberAsk({
  title,
  body,
  admins,
  onMessage,
  labels,
  children,
}: {
  title: string;
  body: string;
  admins: Member[];
  onMessage: (id: string) => void;
  labels: { admin: string; message: string; more: (count: number) => string };
  children: ReactNode;
}) {
  const shown = admins.slice(0, ADMINS_SHOWN);
  return (
    <div className="bg-foreground/[0.025] px-4 py-4">
      <p className="text-[13.5px] font-semibold text-foreground">{title}</p>
      <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{body}</p>
      {shown.length > 0 && (
        <ul className="mt-3 space-y-1">
          {shown.map((one) => (
            <li key={one.id} className="flex items-center gap-2.5 py-1">
              <Avatar id={one.id} character={one.character} size={28} />
              <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                {one.displayName}
                <span className="ms-1.5 font-normal text-muted-foreground">{labels.admin}</span>
              </p>
              <QuietButton busy={false} disabled={false} onClick={() => onMessage(one.id)}>
                {labels.message}
              </QuietButton>
            </li>
          ))}
          {admins.length > shown.length && <li className="ps-[38px] pt-0.5 text-[12px] text-muted-foreground">{labels.more(admins.length - shown.length)}</li>}
        </ul>
      )}
      <div className="mt-4 border-t border-border pt-3.5">{children}</div>
    </div>
  );
}

/** What needs doing, above everything else: what happened, and the way to answer it. */
function Notice({ tone, title, body, action }: { tone: "brand" | "alert"; title: string; body: string; action: ReactNode }) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-2xl border p-4",
        tone === "alert" ? "border-destructive/25 bg-destructive/[0.06]" : "border-brand/25 bg-brand/[0.06]",
      )}
    >
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center self-start rounded-full",
          tone === "alert" ? "bg-destructive/12 text-destructive" : "bg-brand/12 text-brand",
        )}
      >
        {tone === "alert" ? <AlertCircle className="size-4" /> : <Info className="size-4" />}
      </span>
      <div className="min-w-[12rem] flex-1">
        <p className="text-[13.5px] font-semibold text-foreground">{title}</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{body}</p>
      </div>
      <div className="ms-11 shrink-0 sm:ms-0">{action}</div>
    </div>
  );
}

function SolidButton({
  small,
  busy,
  disabled,
  onClick,
  children,
}: {
  small?: boolean;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex cursor-pointer items-center justify-center gap-2 rounded-full bg-foreground font-medium text-background transition-[background-color,transform] hover:bg-foreground/85 active:scale-[0.99] disabled:cursor-default disabled:opacity-50",
        small ? "h-9 px-4 text-[13px]" : "h-11 w-full px-4 text-[13.5px]",
      )}
    >
      {busy && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

function QuietButton({ busy, disabled, onClick, children }: { busy: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
    >
      {busy && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}

/** The page's shape while the plan is read: the plan's card, its facts side by side. */
function PlanSkeleton() {
  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-card" aria-busy>
      <div className="flex items-center gap-3.5 px-4 py-3.5">
        <Bone className="size-9 rounded-[11px]" />
        <div>
          <Bone className="h-4 w-16" />
          <Bone className="mt-2 h-3 w-28" />
        </div>
      </div>
      <div className="grid grid-cols-2 border-t border-border">
        {[0, 1].map((cell) => (
          <div key={cell} className="px-4 py-3">
            <Bone className="h-2.5 w-14" />
            <Bone className="mt-2 h-3 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A word beside a plan's name: on trial, billing to add, its card failed, ending, current. */
function Pill({ tone, children }: { tone?: "alert" | "brand"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-normal",
        tone === "alert" ? "bg-destructive/10 text-destructive" : tone === "brand" ? "bg-brand/12 text-brand" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function PaymentStatus({ status }: { status: Payment["status"] }) {
  const t = useTranslations("billing.status");
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12.5px]", status === "failed" ? "text-destructive" : "text-muted-foreground")}>
      <span className={cn("size-1.5 rounded-full", status === "paid" ? "bg-ok" : status === "failed" ? "bg-destructive" : "bg-foreground/30")} />
      {t(status)}
    </span>
  );
}
