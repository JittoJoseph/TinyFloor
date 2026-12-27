import { OfficeCalculator } from "./OfficePricing";
import s from "./OfficePricing.module.css";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarOff, Check, CreditCard, Lock, Minus, Refund, UserPlus, Users } from "web-shared/components/ui/icons";
import { foundingOpen } from "web-shared/lib/founding";
import { SUPPORT_EMAIL } from "@/components/legal/LegalPage";
import { PLANS } from "@/lib/plans";
import { cn } from "web-shared/lib/utils";
import { CJK_HEADLINE, COLUMN, Closing, Heading, LEAD, MarketingShell, Notes, PlanCards, Questions, quiet } from "./Blocks";

/**
 * The pricing page (docs/pricing.md): Free and Pro up top, then three things
 * that each take one look. What ten people pay against a per-seat tool, one
 * table of what each plan gives, and the billing answers as short notes, then
 * the questions buyers ask, said plainly. The plans carry the page.
 */
export function PricingPage() {
  const t = useTranslations("pricingPage");
  const tl = useTranslations("landings");
  const tq = useTranslations("pricingFaq");
  return (
    <MarketingShell path="/pricing" oneTap>
      <section className={cn(COLUMN, "tf-page-start pb-12 sm:pb-20")}>
        <div className="flex flex-col items-center text-center">
          <h1
            className={cn(
              "font-(family-name:--tf-serif) max-w-[21ch] text-balance text-[40px] font-normal leading-[1.04] tracking-[-0.045em] min-[400px]:text-[44px] sm:text-[64px] lg:text-[72px]",
              CJK_HEADLINE,
            )}
          >
            {t("title")}
            <span className="block text-muted-foreground">{t("muted")}</span>
          </h1>
          <p className={cn(LEAD, "mt-5 max-w-[36rem] text-balance")}>{t("body")}</p>
        </div>
        <PlanCards className="mt-8 sm:mt-12" level="h2" />
      </section>

      <SeatCompare />
      <PlanTable />

      <section className={cn(COLUMN, "pb-16 sm:pb-24")}>
        <Heading title={t("notes.title")} />
        <Notes
          className="mt-8 sm:mt-12"
          items={(
            [
              { key: "cancel", icon: <CalendarOff /> },
              { key: "refund", icon: <Refund /> },
              { key: "change", icon: <UserPlus /> },
              { key: "founding", icon: <Lock /> },
              { key: "size", icon: <Users /> },
              { key: "tax", icon: <CreditCard /> },
            ] as const
          )
            .filter((one) => one.key !== "founding" || foundingOpen())
            .map((one) => ({
              icon: one.icon,
              title: t(`notes.${one.key}.title`),
              body: t(`notes.${one.key}.body`, { email: SUPPORT_EMAIL }),
            }))}
        />
      </section>

      <Questions items={tq.raw("items") as Array<{ q: string; a: string }>} title={tl.rich("faqTitle", { em: quiet })} />

      <Closing />
    </MarketingShell>
  );
}

function SeatCompare() {
  const price = useTranslations("homepage.price");
  const english = useLocale() === "en";
  return (
    <section className={s.pricing} aria-labelledby="price-estimate">
      <div className={s.intro}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img alt="" src="/objects/object-coins.webp" width="68" height="68" loading="lazy" className="mb-4" />
        <h2 id="price-estimate">{english ? "What would your team pay?" : price("title")}</h2>
        <p>{english ? "Pick your team size to compare the monthly cost with tools that charge $8 to $16 per person." : price("body")}</p>
      </div>
      <OfficeCalculator />
    </section>
  );
}

/**
 * Both plans side by side: what differs first (people, help), with no meters,
 * then what both have, as a column of ticks. On a phone the plan columns stay
 * narrow so the whole table fits without scrolling sideways.
 */
function PlanTable() {
  const t = useTranslations("pricingPage.table");
  const tp = useTranslations("homepage.pricing");
  const tm = useTranslations("pricingPage.table.features");
  const th = useTranslations("home.preview");
  const tick = <Check className="mx-auto size-[18px] text-foreground" />;
  const none = <Minus className="mx-auto size-[18px] text-muted-foreground" />;
  const rows: Array<{ label: string; note?: string; cells: ReactNode[] }> = [
    { label: t("meetings"), cells: PLANS.map(() => tick) },
    { label: t("support"), cells: PLANS.map((plan) => (plan.price ? tick : none)) },
    { label: t("people"), cells: PLANS.map((plan) => (plan.price ? t("wholeTeam") : plan.people)) },
    { label: t("history"), cells: PLANS.map((plan) => (plan.history ? t("historyDays", { days: plan.history }) : t("historyAll"))) },
    { label: t("calls"), note: t("callsNote"), cells: PLANS.map(() => tick) },
    ...(["chat", "screen", "whiteboard", "music", "noise"] as const).map((key) => ({
      label: tm(key),
      cells: PLANS.map(() => tick),
    })),
    { label: th("inviteLink"), cells: PLANS.map(() => tick) },
  ];

  return (
    <section className={cn(COLUMN, "py-14 sm:py-24")}>
      <Heading title={t("title")} muted={t("muted")} />
      <table aria-label={t("title")} className="mx-auto mt-9 w-full max-w-[880px] table-fixed text-start [overflow-wrap:anywhere] sm:mt-12">
        <thead>
          <tr>
            <td />
            {PLANS.map((plan) => (
              <th key={plan.key} scope="col" className="w-[25%] pb-4 text-center text-[14px] font-semibold sm:w-[20%] sm:text-[15px]">
                {tp(`${plan.key}.name`)}
                <span className="mt-0.5 block text-[13px] font-normal tabular-nums text-muted-foreground">${plan.price}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-border/70 hover:bg-muted/40">
              <th scope="row" className="py-4 pe-2 text-start text-[14.5px] font-normal leading-snug sm:text-[15.5px]">
                {row.label}
                {row.note && <span className="mt-0.5 block text-[12.5px] text-muted-foreground sm:text-[13px]">{row.note}</span>}
              </th>
              {row.cells.map((cell, i) => (
                <td key={i} className="px-1 text-center text-[14px] font-medium tabular-nums sm:text-[16px]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
