import { getTranslations } from "next-intl/server";
import { ArrowRight } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { guidesIn, readingMinutes } from "web-shared/lib/guides";
import { guideCopies } from "@/lib/guide-copy";
import { landingByKey } from "web-shared/lib/landings";
import { BLOG_PATH, coverSrc, postPath, postsAfter, type BlogPost, type BlogUi, type PostCopy } from "@/lib/blog";
import { postCopy } from "@/lib/blog-copy";
import { absoluteUrl, articleNode, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { JsonLd } from "web-shared/components/JsonLd";
import { AUTHOR } from "web-shared/lib/site";
import { cn } from "web-shared/lib/utils";
import { emphasised } from "@/lib/words";
import { CJK_HEADLINE, COLUMN, Closing, H2, INK, LEAD, MarketingShell, Questions, quiet } from "@/components/home/Blocks";
import { ArticleSections, READ, linked, numberItems } from "@/components/guides/ArticleSections";
import { GuideCard } from "@/components/guides/GuidePage";
import { byline } from "@/components/guides/Byline";

export const postDate = (locale: string, date: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** A post's cover, the illustration made for it, under its headline and on every card. */
export function Cover({ post, alt, priority = false, className }: { post: BlogPost; alt: string; priority?: boolean; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-[28px] bg-muted", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={coverSrc(post)}
        alt={alt}
        width={1600}
        height={900}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        className="aspect-video h-auto w-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out motion-safe:group-hover:scale-[1.02]"
      />
    </div>
  );
}

/**
 * One post, laid out the way the big product blogs set theirs: a centred
 * headline with who wrote it, when and under what; a wide cover beneath the title; then one reading column with the points to take away first,
 * the sections, where TinyFloor fits and the sources its text links to.
 * After it, related articles with their covers, the guides that go further,
 * and the questions.
 */
export async function BlogPostPage({ post, copy, ui, locale }: { post: BlogPost; copy: PostCopy; ui: BlogUi; locale: string }) {
  const t = await getTranslations("guides");
  const tl = await getTranslations("landings");
  const path = postPath(post);
  const sections = numberItems(copy.sections);
  const related = await Promise.all(postsAfter(post, locale, 3).map(async (one) => ({ post: one, copy: await postCopy(locale, one.slug) })));
  const guides = guidesIn(locale).filter((guide) => post.guides.includes(guide.key));
  const guideWords = guides.length ? await guideCopies(locale) : null;

  return (
    <MarketingShell path={path} oneTap>
      <JsonLd
        schema={pageGraph({
          locale,
          path,
          name: copy.meta.title,
          description: copy.meta.description,
          parents: [{ name: ui.label, path: BLOG_PATH }],
          image: coverSrc(post),
          mainEntity: `${absoluteUrl(locale, path)}#article`,
          nodes: [
            {
              ...articleNode({
                locale,
                path,
                headline: copy.title.replace(/<\/?em>/g, ""),
                description: copy.meta.description,
                published: post.published,
                updated: post.updated,
                image: coverSrc(post),
              }),
              "@type": "BlogPosting",
              articleSection: ui.categories[post.category],
            },
            faqNode(locale, path, copy.faq),
          ],
        })}
      />

      <article>
        <header className={cn(COLUMN, "tf-page-start")}>
          <div className="mx-auto max-w-[60rem] text-center">
            <h1 className={cn("tf-article-heading", CJK_HEADLINE)}>
              {emphasised(copy.title, locale, "")}
            </h1>
            <p className="tf-byline mt-5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[14px] text-muted-foreground">
              <span>{byline(t("by", { name: AUTHOR.name }))}</span>
              <span aria-hidden>·</span>
              <time dateTime={post.updated}>
                {post.updated === post.published
                  ? postDate(locale, post.published)
                  : t("updated", { date: postDate(locale, post.updated) })}
              </time>
              <span aria-hidden>·</span>
              <Link href={BLOG_PATH} className="transition-colors hover:text-foreground hover:underline">
                {ui.label} · {ui.categories[post.category]}
              </Link>
              <span aria-hidden>·</span>
              <span>{t("minutes", { count: readingMinutes(copy, locale) })}</span>
            </p>
          </div>
        </header>

        <div className={cn(COLUMN, "mt-7 sm:mt-10")}>
          <Cover post={post} alt={copy.coverAlt} priority className="mx-auto max-w-[830px] rounded-[20px] sm:rounded-[28px]" />
          <div className={READ}>
            <p className={cn(LEAD, "mt-7 text-pretty text-foreground/85 sm:mt-10 sm:text-[20px] sm:leading-[1.7]")}>{linked(copy.intro)}</p>
            <section aria-labelledby="takeaways" className="mt-9 rounded-[22px] bg-[#f2f6ff] p-5 sm:p-8">
              <h2 id="takeaways" className="[font-family:var(--tf-serif)] text-[29px] leading-tight tracking-[-0.03em]">
                {ui.takeaways}
              </h2>
              <ul className="mt-4 grid gap-3">
                {copy.takeaways.map((point) => (
                  <li key={point} className="relative ps-5 text-[16px] leading-[1.6] text-foreground/85">
                    <span aria-hidden className="absolute start-0 top-[0.65em] size-1.5 rounded-full bg-[#6783c4]" />
                    {linked(point)}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <nav aria-label={t("contents")} className={cn(COLUMN, "mt-6")}>
          <details className={cn(READ, "rounded-[18px] bg-muted/70 px-5 sm:px-6")}>
            <summary className="cursor-pointer py-4 text-[16px] font-medium">{t("contents")}</summary>
            <ol className="grid gap-3 pb-6 text-[15px] text-muted-foreground">
              {sections.map((section, i) => (
                <li key={section.title}>
                  <a href={`#section-${i + 1}`} className="flex gap-3 hover:text-foreground hover:underline">
                    <span className="min-w-5 tabular-nums">{i + 1}</span>
                    {section.title}
                  </a>
                </li>
              ))}
              <li><a href="#sources" className="hover:text-foreground hover:underline">{ui.sources}</a></li>
            </ol>
          </details>
        </nav>

        <div className={cn(COLUMN, "pb-20 sm:pb-24")}>
          <div className={cn(READ, "[&_h2]:[font-family:var(--tf-serif)]")}>
            <ArticleSections sections={sections} />

            <aside className="mt-16 rounded-[24px] bg-muted/80 p-6 sm:mt-20 sm:p-8">
              <h2 className="text-[32px] font-normal leading-tight tracking-[-0.03em]">{copy.fit.title}</h2>
              <p className="mt-3 text-[16px] leading-[1.7] text-foreground/80">{linked(copy.fit.body)}</p>
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <Link href="/lobby" data-cta="blog" className={cn(INK, "h-auto min-h-12 whitespace-normal rounded-full py-3 text-center")}>
                  {t("fitCta")}
                </Link>
                {post.pages.map((key) => (
                  <Link
                    key={key}
                    href={`/${landingByKey(key).slug}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-background/70 px-4 py-2 text-[14px] font-medium transition-colors hover:bg-background"
                  >
                    {tl(`pages.${key}.label`)}
                    <ArrowRight className="size-3.5 text-muted-foreground rtl:rotate-180" />
                  </Link>
                ))}
              </div>
            </aside>

            <section id="sources" aria-labelledby="sources-title" className="scroll-mt-24 pt-14 sm:pt-16">
              <h2 id="sources-title" className="text-[30px] font-normal leading-tight tracking-[-0.03em]">
                {ui.sources}
              </h2>
              <ol className="mt-5 grid gap-3">
                {copy.sources.map((source, index) => (
                  <li key={source.url} id={`source-${index + 1}`} className="flex scroll-mt-24 gap-3 text-[14.5px] leading-[1.6]">
                    <span className="w-6 shrink-0 tabular-nums text-faint">{index + 1}.</span>
                    <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-foreground underline decoration-foreground/25 underline-offset-[3px] transition-colors hover:decoration-foreground"
                      >
                        {source.title}
                      </a>
                      {source.note && <> · {source.note}</>}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </div>
      </article>

      {related.length > 0 && (
        <section className={cn(COLUMN, "pb-20 sm:pb-28")}>
          <h2 className={cn(H2, CJK_HEADLINE, "[font-family:var(--tf-serif)] text-center")}>{ui.related}</h2>
          <ul className="mx-auto mt-7 grid gap-x-6 gap-y-6 md:mt-12 md:grid-cols-3">
            {related.map((one) => (
              <li key={one.post.slug}>
                <PostCard row post={one.post} copy={one.copy} ui={ui} locale={locale} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {guideWords && (
        <section className={cn(COLUMN, "pb-20 sm:pb-28")}>
          <h2 className={cn(H2, CJK_HEADLINE, "[font-family:var(--tf-serif)] text-center")}>{ui.guides}</h2>
          <ul className="tf-bookmarks mx-auto grid gap-x-6 gap-y-12 md:grid-cols-3">
            {guides.map((guide) => (
              <li key={guide.slug}>
                <GuideCard guide={guide} title={guideWords[guide.key].label} description={guideWords[guide.key].meta.description} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <Questions items={copy.faq} title={t.rich("faqTitle", { em: quiet })} />
      <Closing />
    </MarketingShell>
  );
}

/** The newest story gets a wider lead on the index. Related stories keep the same art and byline. */
export function PostCard({
  post, copy, ui, locale, priority = false, row = false, featured = false,
}: {
  post: BlogPost;
  copy: PostCopy;
  ui: BlogUi;
  locale: string;
  priority?: boolean;
  row?: boolean;
  featured?: boolean;
}) {
  return (
    <Link
      href={postPath(post)}
      className={cn(
        "group block",
        row && "max-md:flex max-md:items-center max-md:gap-4",
        featured && "border-b border-border pb-10 md:grid md:grid-cols-[1.18fr_1fr] md:items-center md:gap-10 md:pb-14 lg:gap-14",
      )}
    >
      <Cover
        post={post}
        alt={copy.coverAlt}
        priority={priority}
        className={cn("rounded-[20px]", row && "max-md:w-[36%] max-md:shrink-0 max-md:rounded-[14px]")}
      />
      <div className={cn("min-w-0", row && "max-md:flex-1")}>
        <h3 className={cn(
          "mt-5 text-balance [font-family:var(--tf-serif)] text-[28px] font-normal leading-[1.12] tracking-[-0.03em] [overflow-wrap:anywhere] transition-colors group-hover:text-foreground/75",
          featured && "text-[31px] md:mt-0 lg:text-[41px]",
          row && "max-md:mt-0 max-md:text-[21px]",
          CJK_HEADLINE,
        )}>
          {featured ? emphasised(copy.title, locale, "") : copy.label}
        </h3>
        {featured && <p className="mt-4 text-pretty text-[16px] leading-relaxed text-muted-foreground">{copy.meta.description}</p>}
        <p className={cn("mt-3 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground", row && "max-md:mt-2 max-md:text-[12px]")}>
          <span>{ui.categories[post.category]}</span>
          <span aria-hidden>·</span>
          <time dateTime={post.published}>{postDate(locale, post.published)}</time>
        </p>
      </div>
    </Link>
  );
}
