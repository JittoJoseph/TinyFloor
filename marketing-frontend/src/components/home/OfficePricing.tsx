import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Check } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { MORE_SEATS, PLANS } from "@/lib/plans";
import { PlanAction } from "./PlanAction";
import { PriceSlider } from "./PriceSlider";
import s from "./OfficePricing.module.css";

export function OfficePricing() {
  const hero = useTranslations("homepage.hero");
  const locale = useLocale();
  const english = locale === "en";
  const price = useTranslations("homepage.price");
  const plans = useTranslations("homepage.pricing");
  const table = useTranslations("pricingPage.table");
  const [free, pro] = PLANS;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const features = {
    free: [
      plans("list.people", { people: free.people }),
      english ? `${free.history} days of chat history` : `${table("history")} · ${table("historyDays", { days: free.history })}`,
      english ? "Video calls and screen sharing" : plans("list.meetings"),
    ],
    pro: [
      plans("list.people", { people: pro.people }),
      english ? "Full chat history" : plans("list.history"),
      english ? "Priority support" : table("support"),
    ],
  };

  return (
    <section id="plans" className={s.pricing} aria-labelledby="plans-title">
      <div className={s.intro}>
        <h2 id="plans-title">{english ? `${money.format(pro.price)} a month for the whole office.` : price("title")}</h2>
        <p>
          {english
            ? `Pro covers up to ${pro.people} people. Teams of ${free.people === 3 ? "three" : free.people} or fewer can use TinyFloor for free.`
            : price("body")}
        </p>
      </div>
      <OfficeCalculator />
      {PLANS.map((plan) => {
        const isFree = plan.key === "free";
        const name = plans(`${plan.key}.name`);
        return (
          <section key={plan.key} className={`${s.card} ${isFree ? s.free : s.pro}`}>
            <h3>{name}</h3>
            <p className={s.rate}>
              <bdi>{money.format(plan.price)}</bdi>
              {english ? "per office / month" : plans("month")}
            </p>
            <ul data-motion="">
              {features[plan.key].map((feature) => (
                <li key={feature}>
                  <Check size={17} strokeWidth={1.9} aria-hidden />
                  {feature}
                </li>
              ))}
            </ul>
            {isFree ? (
              <Link href="/create" className={`${s.action} tf-button tf-forward`}>
                {english ? `Start with ${name}` : plans("choose", { plan: name })}
              </Link>
            ) : (
              <PlanAction
                fallback={hero("cta")}
                choose={english ? `Try ${name} for 14 days` : plans("choose", { plan: name })}
                soon={plans("soon")}
                className={`${s.action} tf-button tf-ink tf-forward`}
                soonClassName={`${s.action} text-white`}
              />
            )}
          </section>
        );
      })}
      <Link href="/pricing" className={s.compare}>
        {english ? "Compare plans" : price("more")}
        <ArrowRight size={14} className="rtl:rotate-180" aria-hidden />
      </Link>
    </section>
  );
}

export function OfficeCalculator() {
  const locale = useLocale();
  const english = locale === "en";
  const price = useTranslations("homepage.price");
  const [free, pro] = PLANS;
  return (
    <div className={s.coral}>
      <PriceSlider
        locale={locale}
        free={free.people}
        covers={pro.people}
        most={MORE_SEATS.most}
        low={8}
        high={16}
        labels={{
          team: price("team"),
          people: price.raw("people") as string,
          ours: price("ours"),
          theirs: english ? "At {low}–{high} per person" : (price.raw("theirs") as string),
          month: price("month"),
          freeNote: price("freeNote"),
          stepNote: price("stepNote"),
        }}
      />
    </div>
  );
}
