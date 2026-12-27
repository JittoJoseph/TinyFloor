import type { ReactElement, ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { Locale } from "web-shared/lib/i18n/routing";
import { landingByKey, type LandingKey } from "web-shared/lib/landings";
import { ArrowRight } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { absoluteUrl, articleNode, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { JsonLd } from "web-shared/components/JsonLd";
import { cn } from "web-shared/lib/utils";
import { emphasised } from "@/lib/words";
import { CJK_HEADLINE, COLUMN, Closing, INK, LEAD, MarketingShell, Questions } from "@/components/home/Blocks";
import { READ } from "@/components/guides/ArticleSections";
import { OUT_OF_OFFICE_PATH, STANDUP_PATH, TOOLS_PATH } from "@/lib/tools/catalog";
import { OFFICE_COSTS_PATH } from "@/lib/tools/office-costs";
import { TIME_ZONES_PATH } from "@/lib/tools/time-zones";
import { TOOLS_HUB } from "@/lib/tools/hub-copy";
import { RelatedTools } from "./RelatedTools";

/** Question pickers lead to the watercooler. Other tools lead to the specific workflow they support. */
const workplace: Record<string, LandingKey> = {
  [STANDUP_PATH]: "standup",
  [TIME_ZONES_PATH]: "meetingRoom",
  [OFFICE_COSTS_PATH]: "virtualOffice",
  [OUT_OF_OFFICE_PATH]: "presence",
};

/** What every free tool's page says around the tool itself (lib/tools). */
export interface ToolCopy {
  meta: { title: string; description: string };
  eyebrow: string;
  /** The word before the date the page was last updated. */
  updated: string;
  title: string;
  intro: string;
  fit: { title: string; body: string; cta: string };
  faqTitle: string;
  faq: Array<{ q: string; a: string }>;
}

/**
 * A free tool's page: the headline, the tool, then its article in the guides'
 * column, where TinyFloor fits, and the FAQ. Written in the page's own language.
 */
export function ToolPage({
  locale,
  path,
  updated,
  copy,
  island,
  tool,
  children,
}: {
  locale: string;
  path: string;
  /** YYYY-MM-DD. */
  updated: string;
  copy: ToolCopy;
  island?: "calculator" | "planner" | "standup" | "writer";
  tool: ReactElement;
  children: ReactNode;
}) {
  const t = useTranslations("landings");
  const hub = TOOLS_HUB[locale as Locale];
  const product = landingByKey(workplace[path] ?? "watercooler");
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${updated}T00:00:00Z`),
  );

  return (
    <MarketingShell path={path} oneTap>
      <JsonLd
        schema={pageGraph({
          locale,
          path,
          name: copy.meta.title,
          description: copy.meta.description,
          parents: [{ name: hub.label, path: TOOLS_PATH }],
          mainEntity: `${absoluteUrl(locale, path)}#article`,
          nodes: [
            articleNode({ locale, path, headline: copy.meta.title, description: copy.meta.description, updated }),
            faqNode(locale, path, copy.faq),
          ],
        })}
      />

      <article lang={locale} className="[overflow-wrap:anywhere]">
        <header className={cn(COLUMN, "tf-page-start text-center")}>
          <div className="mx-auto max-w-[57rem]">
            <h1
              className={cn(
                "tf-article-heading text-balance font-normal leading-[1.05] tracking-[-0.043em]",
                CJK_HEADLINE,
              )}
            >
              {emphasised(copy.title, locale, "")}
            </h1>
            <p className={cn(READ, LEAD, "mt-4 text-balance sm:mt-5")}>{copy.intro}</p>
            <p className="mt-5 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[14px] text-muted-foreground">
              <Link href={TOOLS_PATH} className="font-medium text-foreground underline-offset-4 hover:underline">{hub.label}</Link>
              <span aria-hidden>·</span>
              <span>{copy.updated} <time dateTime={updated}>{date}</time></span>
            </p>
          </div>
        </header>

        <div className={cn(COLUMN, "mt-7 sm:mt-10")}>
          <div
            className="tf-tool mx-auto max-w-[54rem] [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:py-2 [&_button]:leading-snug"
            data-tool-island={island}
            data-tool-props={island ? JSON.stringify(tool.props) : undefined}
          >
            {tool}
          </div>
        </div>

        <div className={cn(COLUMN, "pb-20 sm:pb-28")}>
          <div className={READ}>
            {children}

            <aside className="mt-16 border-y border-border py-10 sm:mt-20 sm:py-12">
              <h2 className={cn("text-balance font-[family-name:var(--tf-serif)] text-[34px] leading-[1.08] tracking-[-0.035em] sm:text-[42px]", CJK_HEADLINE)}>
                {copy.fit.title}
              </h2>
              <p className="mt-4 text-pretty text-[17px] leading-[1.7] text-muted-foreground">{copy.fit.body}</p>
              <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
                <Link href="/lobby" data-cta="tool" className={cn(INK, "h-auto min-h-11 whitespace-normal py-3 text-center sm:h-auto")}>
                  {copy.fit.cta}
                </Link>
                <Link href={`/${product.slug}`} className="inline-flex items-center gap-1.5 text-[15px] font-medium underline-offset-4 hover:underline">
                  {t(`pages.${product.key}.label`)}
                  <ArrowRight className="size-4 shrink-0 rtl:rotate-180" />
                </Link>
              </div>
            </aside>

            <RelatedTools locale={locale} path={path} />
          </div>
        </div>
      </article>

      <Questions items={copy.faq} title={emphasised(copy.faqTitle, locale, "text-muted-foreground/75")} />

      <Closing />
    </MarketingShell>
  );
}
