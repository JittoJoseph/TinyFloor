import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { GUIDES_PATH, guidePath, guidesIn, readingMinutes, type GuideKey } from "web-shared/lib/guides";
import { guideCopies } from "@/lib/guide-copy";
import { pageMetadata } from "web-shared/lib/seo";
import { pageGraph } from "web-shared/lib/structured-data";
import { emphasised } from "@/lib/words";
import { cn } from "web-shared/lib/utils";
import { JsonLd } from "web-shared/components/JsonLd";
import { CJK_HEADLINE, COLUMN, Closing, LEAD, MarketingShell } from "@/components/home/Blocks";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { GuideCard, GuideImage } from "./GuidePage";
import styles from "./guides.module.css";

type Props = { params: Promise<{ locale: string }> };

export async function guidesMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "guides.hub" });
  return pageMetadata({ locale, path: GUIDES_PATH, title: t("meta.title"), description: t("meta.description") });
}

// Prioritize choosing and running a remote office. Every other localized guide stays directly linked.
const lead: GuideKey[] = ["bestVirtualOffice", "remoteTools", "manageRemote", "remoteCommunication", "gatherPricing", "onboardingChecklist"];

export async function GuidesHub({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("guides");
  const copies = await guideCopies(locale);
  const rank = (key: GuideKey) => lead.includes(key) ? lead.indexOf(key) : lead.length;
  const guides = guidesIn(locale).sort((a, b) => rank(a.key) - rank(b.key));

  return (
    <MarketingShell path={GUIDES_PATH}>
      <JsonLd
        schema={pageGraph({ locale, path: GUIDES_PATH, type: "CollectionPage", name: t("hub.meta.title"), description: t("hub.meta.description") })}
      />
      <section className={cn(COLUMN, "tf-page-start pb-16 sm:pb-24")}>
        <header className={styles.hub}>
          <h1 className={CJK_HEADLINE}>{emphasised(t.raw("hub.title") as string, locale, "text-foreground")}</h1>
          <p className={cn(LEAD, "mt-5 max-w-[34rem] text-balance")}>{t("hub.body")}</p>
        </header>
        <ul className="mt-8 grid gap-x-7 gap-y-8 sm:mt-12 md:grid-cols-2">
          {guides.slice(0, 2).map((guide) => (
            <li key={guide.slug}>
              <GuideCard guide={guide} title={copies[guide.key].label} description={copies[guide.key].meta.description} priority />
            </li>
          ))}
        </ul>
        {guides.length > 2 && (
          <>
            <h2 className={styles.more}>{t.rich("moreTitle", { em: (words) => words })}</h2>
            <ul className={styles.directory}>
              {guides.slice(2).map((guide) => (
                <li key={guide.slug}>
                  <Link href={guidePath(guide)} className="group">
                    <GuideImage guide={guide} alt="" className={styles.thumb} />
                    <div>
                      <h3>{copies[guide.key].label}</h3>
                      <span>{t("minutes", { count: readingMinutes(copies[guide.key], locale) })}</span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <Closing />
    </MarketingShell>
  );
}
