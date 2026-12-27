import { getTranslations } from "next-intl/server";
import { ArrowRight } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { GUIDES_PATH, guideCover, guidePath, guidesAfter, readingMinutes, type Guide } from "web-shared/lib/guides";
import { guideCopies } from "@/lib/guide-copy";
import { landingByKey } from "web-shared/lib/landings";
import { absoluteUrl, articleNode, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { JsonLd } from "web-shared/components/JsonLd";
import { AUTHOR } from "web-shared/lib/site";
import { cn } from "web-shared/lib/utils";
import { emphasised } from "@/lib/words";
import { CJK_HEADLINE, COLUMN, Closing, H2, INK, LEAD, MarketingShell, Questions, quiet } from "@/components/home/Blocks";
import { RelatedTools } from "@/components/tools/RelatedTools";
import { postsForGuide } from "@/lib/blog";
import { FromTheBlog } from "@/components/blog/FromTheBlog";
import { ArticleContents, ArticleSections, numberItems } from "./ArticleSections";
import { byline } from "./Byline";
import styles from "./guides.module.css";

const dateIn = (locale: string, date: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/**
 * One guide (docs/search.md): a headline, who wrote it and when, a list of its
 * sections, then the sections themselves, read in one narrow column. Steps
 * and activities are numbered through the whole guide, so "20 activities"
 * counts to 20. Where TinyFloor fits comes last, said once and plainly, then
 * the questions and the other guides.
 */
export async function GuidePage({ guide, locale }: { guide: Guide; locale: string }) {
  const t = await getTranslations("guides");
  const tl = await getTranslations("landings");
  const copies = await guideCopies(locale);
  const copy = copies[guide.key];
  const path = guidePath(guide);
  const minutes = readingMinutes(copy, locale);

  const sections = numberItems(copy.sections);

  return (
    <MarketingShell path={path} oneTap>
      <JsonLd
        schema={pageGraph({
          locale,
          path,
          name: copy.meta.title,
          description: copy.meta.description,
          parents: [{ name: t("label"), path: GUIDES_PATH }],
          image: guideCover(guide),
          mainEntity: `${absoluteUrl(locale, path)}#article`,
          nodes: [
            articleNode({ locale, path, headline: copy.meta.title, description: copy.meta.description, published: guide.published, updated: guide.updated, image: guideCover(guide) }),
            faqNode(locale, path, copy.faq),
          ],
        })}
      />

      <article>
        <header className={cn(COLUMN, styles.cover)}>
          <div>
            <nav className={styles.trail} aria-label={t("label")}>
              <Link href="/">TinyFloor</Link>
              <span aria-hidden>/</span>
              <Link href={GUIDES_PATH}>{t("label")}</Link>
            </nav>
            <h1
              className={cn(
                "text-balance text-[36px] font-normal leading-[1.06] tracking-[-0.04em] min-[400px]:text-[40px] sm:text-[56px]",
                CJK_HEADLINE,
              )}
            >
              {emphasised(copy.title, locale, "text-foreground")}
            </h1>
            <p className="tf-byline mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-muted-foreground">
              <span>{byline(t("by", { name: AUTHOR.name }))}</span>
              <span aria-hidden>·</span>
              <span>{t("minutes", { count: minutes })}</span>
              <span aria-hidden>·</span>
              <time dateTime={guide.updated}>{t("updated", { date: dateIn(locale, guide.updated) })}</time>
            </p>
          </div>
          <GuideImage guide={guide} alt="" priority />
        </header>

        <div className={cn(COLUMN, "pb-20 sm:pb-28")}>
          <div className={styles.reading}>
            <nav aria-label={t("contents")} className={styles.contents}>
              <ArticleContents sections={sections} label={t("contents")} />
            </nav>
            <div className={styles.story}>
              <p className={cn(LEAD, styles.introduction)}>{copy.intro}</p>
              <ArticleSections sections={sections} />

              <aside className="mt-16 rounded-[24px] bg-muted p-6 sm:mt-20 sm:p-8 [corner-shape:squircle]">
                <h2 className="tf-section-title">{copy.fit.title}</h2>
                <p className="mt-3 text-[16px] leading-[1.7] text-foreground/80">{copy.fit.body}</p>
                <div className="mt-6 flex flex-wrap items-center gap-2">
                  <Link href="/lobby" data-cta="guide" className={cn(INK, "h-auto min-h-11 whitespace-normal rounded-full text-center")}>
                    {t("fitCta")}
                  </Link>
                  {guide.pages.map((key) => (
                    <Link
                      key={key}
                      href={`/${landingByKey(key).slug}`}
                      className="tf-button inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-4 py-2 text-[14px] font-medium transition-colors hover:bg-background"
                    >
                      {tl(`pages.${key}.label`)}
                      <ArrowRight className="size-3.5 text-muted-foreground rtl:rotate-180" />
                    </Link>
                  ))}
                </div>
              </aside>

              <RelatedTools locale={locale} path={path} />
            </div>
          </div>
        </div>
      </article>

      <Questions items={copy.faq} title={t.rich("faqTitle", { em: quiet })} />

      <FromTheBlog posts={postsForGuide(guide.key, locale).slice(0, 3)} locale={locale} />

      <section className={cn(COLUMN, "pb-24 sm:pb-32")}>
        <h2 className={cn(H2, CJK_HEADLINE, "text-center")}>{t.rich("moreTitle", { em: quiet })}</h2>
        <ul className="tf-bookmarks mx-auto grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
          {/* The closest guides first, then the ones after it, round the list: every guide is linked from others, the newest too. */}
          {guidesAfter(guide, locale, 4).map((other) => (
              <li key={other.slug}>
                <GuideCard guide={other} title={copies[other.key].label} description={copies[other.key].meta.description} />
              </li>
            ))}
        </ul>
        <p className="mt-8 text-center">
          <Link href={GUIDES_PATH} className="inline-flex items-center gap-1.5 text-[14px] font-medium text-muted-foreground transition-colors hover:text-foreground">
            {t("all")}
            <ArrowRight className="size-3.5 rtl:rotate-180" />
          </Link>
        </p>
      </section>

      <Closing />
    </MarketingShell>
  );
}

/** A guide's cover, the illustration made for it: under its headline and on its card. Decorative, so it has no alt text of its own. */
export function GuideImage({ guide, alt, priority = false, className }: { guide: Guide; alt: string; priority?: boolean; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-[22px] bg-muted [corner-shape:squircle]", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={guideCover(guide)}
        alt={alt}
        width={1600}
        height={900}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding={priority ? "auto" : "async"}
        className="aspect-video h-auto w-full object-cover transition-transform duration-500 ease-out motion-safe:group-hover:scale-[1.025]"
      />
    </div>
  );
}

/** A guide on an index or under another guide: its cover, its name and what it covers. */
export function GuideCard({ guide, title, description, priority = false }: { guide: Guide; title: string; description: string; priority?: boolean }) {
  return (
    <Link href={guidePath(guide)} className="group flex h-full flex-col">
      <GuideImage guide={guide} alt="" priority={priority} />
      <span className={styles.cardTitle}>{title}</span>
      <span className="mt-2 line-clamp-2 text-[14.5px] leading-[1.55] text-muted-foreground">{description}</span>
    </Link>
  );
}
