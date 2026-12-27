import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowRight } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import type { Locale } from "web-shared/lib/i18n/routing";
import { HUBS, LANDINGS, LANDING_GROUPS, type LandingGroup } from "web-shared/lib/landings";
import { pageMetadata } from "web-shared/lib/seo";
import { absoluteUrl, pageGraph } from "web-shared/lib/structured-data";
import { emphasised } from "@/lib/words";
import { cn } from "web-shared/lib/utils";
import { hubArticle } from "@/lib/landing-articles";
import { JsonLd } from "web-shared/components/JsonLd";
import { ArticleSections, READ, numberItems } from "@/components/guides/ArticleSections";
import { CJK_HEADLINE, COLUMN, Closing, LEAD, MarketingShell } from "@/components/home/Blocks";
import { illustrationFor } from "@/lib/illustrations";

type Props = { params: Promise<{ locale: string }> };

/** The page's metadata, from `landings.hubs.<group>.meta`. */
export function hubMetadata(group: LandingGroup) {
  return async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale: locale as Locale, namespace: "landings.hubs" });
    return pageMetadata({ locale, path: `/${HUBS[group]}`, title: t(`${group}.meta.title`), description: t(`${group}.meta.description`) });
  };
}

/**
 * The index of one group of pages (docs/search.md): a heading, then every page in the
 * group as a card with its name and the one line it says about itself, then
 * the other indexes. It is how a visitor, and a crawler, finds all of them.
 */
export async function HubPage({ group, params }: { group: LandingGroup; params: Props["params"] }) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("landings");
  const path = `/${HUBS[group]}`;
  const pages = LANDINGS.filter((page) => page.group === group);
  // What's behind the list, where this language has it: a few short sections under the cards.
  const article = await hubArticle(locale, group);
  const comparison = group === "compare";
  const listId = `${absoluteUrl(locale, path)}#pages`;

  return (
    <MarketingShell path={path}>
      <JsonLd
        schema={pageGraph({
          locale,
          path,
          type: "CollectionPage",
          name: t(`hubs.${group}.meta.title`),
          description: t(`hubs.${group}.meta.description`),
          mainEntity: listId,
          nodes: [{
            "@type": "ItemList",
            "@id": listId,
            itemListElement: pages.map((page, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: t(`pages.${page.key}.label`),
              url: absoluteUrl(locale, `/${page.slug}`),
            })),
          }],
        })}
      />
      <section className={cn(COLUMN, "tf-page-start pb-16 sm:pb-24")}>
        <div className="flex flex-col items-center text-center">
          <h1
            className={cn(
              "[font-family:var(--tf-serif)] max-w-[22ch] text-balance text-[clamp(2.8rem,6vw,5rem)] font-normal leading-[1.04] tracking-[-0.045em] [overflow-wrap:anywhere]",
              CJK_HEADLINE,
            )}
          >
            {emphasised(t.raw(`hubs.${group}.title`) as string, locale, "")}
          </h1>
          <p className={cn(LEAD, "mt-5 max-w-[37rem] text-balance")}>{t(`hubs.${group}.body`)}</p>
        </div>

        <ul
          id="pages"
          className={cn(
            "tf-directory mx-auto mt-8 grid gap-x-7 sm:mt-12 md:grid-cols-2",
            comparison ? "max-w-[1056px] lg:gap-x-16" : "gap-y-12 lg:grid-cols-3",
          )}
        >
          {pages.map((page, index) => {
            const image = illustrationFor(page.slug);
            return (
              <li key={page.slug} className="min-w-0">
                <Link
                  href={`/${page.slug}`}
                  className={cn("group block h-full", comparison && "border-t border-border py-7")}
                >
                  {image && (
                    <div className="mb-5 overflow-hidden rounded-[20px] bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={image}
                        alt=""
                        width={1600}
                        height={900}
                        loading={index < 3 ? "eager" : "lazy"}
                        decoding="async"
                        className="aspect-video w-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.025]"
                      />
                    </div>
                  )}
                  <h2 className={cn(
                    "[font-family:var(--tf-serif)] flex items-start justify-between gap-4 text-balance text-[27px] font-normal leading-[1.12] tracking-[-0.035em] [overflow-wrap:anywhere]",
                    CJK_HEADLINE,
                  )}>
                    {t(`pages.${page.key}.label`)}
                    <ArrowRight className="mt-1 size-[18px] shrink-0 rtl:rotate-180 motion-safe:transition-transform motion-safe:group-hover:translate-x-1 rtl:motion-safe:group-hover:-translate-x-1" />
                  </h2>
                  <p className="mt-2 text-pretty text-[15px] leading-relaxed text-muted-foreground">{t(`pages.${page.key}.meta.description`)}</p>
                </Link>
              </li>
            );
          })}
        </ul>

        {article && (
          <div className={cn(READ, "mt-10 border-t border-border sm:mt-16 [&_h2]:[font-family:var(--tf-serif)]")}>
            <ArticleSections sections={numberItems(article)} />
          </div>
        )}

        <nav aria-label={(t.raw("relatedTitle") as string).replace(/<\/?em>/g, "")} className="mt-14 flex flex-wrap justify-center gap-2">
          {LANDING_GROUPS.filter((other) => other !== group).map((other) => (
            <Link
              key={other}
              href={`/${HUBS[other]}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[14px] font-medium transition-colors hover:bg-foreground/[0.1]"
            >
              {t(other)}
              <ArrowRight className="size-3.5 text-muted-foreground rtl:rotate-180" />
            </Link>
          ))}
        </nav>
      </section>
      <Closing />
    </MarketingShell>
  );
}
