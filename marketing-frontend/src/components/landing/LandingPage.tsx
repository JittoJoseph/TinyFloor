import { ChatPreview, MeetingPreview } from "@/components/home/ProductPreviews";
import daylight from "@/components/home/Daylight.module.css";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import {
  ArrowRight,
  Footprints,
  Globe,
  Sun,
  type AppIcon,
} from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { COMPARE_ROWS, HUBS, LANDINGS, LANDING_GROUPS, landingByKey, relatedLandings, type Landing, type LandingKey } from "web-shared/lib/landings";
import { guidesFor } from "web-shared/lib/guides";
import { postsForPage } from "@/lib/blog";
import { FromTheBlog } from "@/components/blog/FromTheBlog";
import { guideCopies } from "@/lib/guide-copy";
import { GuideCard } from "@/components/guides/GuidePage";
import { absoluteUrl, articleNode, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { AUTHOR } from "web-shared/lib/site";
import { byline } from "@/components/guides/Byline";
import { JsonLd } from "web-shared/components/JsonLd";
import { Logo } from "web-shared/components/app/Logo";
import { cn } from "web-shared/lib/utils";
import { emphasised } from "@/lib/words";
import { COLUMN, Closing, FloorMoments, H2, Joined, LEAD, MarketingShell, Questions, CJK_HEADLINE, quiet } from "@/components/home/Blocks";
import { ArticleSections, numberItems } from "@/components/guides/ArticleSections";
import { illustrationFor } from "@/lib/illustrations";
import { landingArticle } from "@/lib/landing-articles";

type Row = (typeof COMPARE_ROWS)[number];

interface LandingCopy {
  subtitle: string;
  /** A page without its own article (lib/landing-articles): three short points. */
  points?: Array<{ title: string; body: string }>;
  /** The other product, row by row. A row it has no answer for is left out of the table. */
  them?: Partial<Record<Row, string>>;
  /** Feature pages: a few words for the nav's Product menu. */
  line?: string;
  faq: Array<{ q: string; a: string }>;
}

/** An icon for each of the three reasons on a page without its own article, in the order its copy lists them. */
const POINT_ICONS: Partial<Record<LandingKey, [AppIcon, AppIcon, AppIcon]>> = {
  wonder: [Footprints, Globe, Sun],
};

/** Each family keeps the same localized content and links, with its own opening layout. */
export async function LandingPage({ page, locale }: { page: Landing; locale: string }) {
  const t = await getTranslations("landings");
  const tg = await getTranslations("guides");
  const copyOf = (key: LandingKey) => t.raw(`pages.${key}` as Parameters<typeof t.raw>[0]) as LandingCopy;
  const copy = copyOf(page.key);
  // The page's own long text where this language has it (lib/landing-articles): it takes
  // the place of the three short points and the home page's moments, so nothing is shared.
  const article = await landingArticle(locale, page.key);
  const feature = page.group === "features";
  const comparison = page.group === "compare";
  const split = page.group === "teams" || page.group === "useCases";
  // Only move an existing, uncaptioned screenshot up to the feature header.
  const screen = feature ? article?.find(({ image }) => image && !image.caption)?.image : undefined;
  const image = screen?.src ?? illustrationFor(page.slug) ?? undefined;
  const sections = article && numberItems(article.map((part) => screen && part.image === screen ? { ...part, image: undefined } : part));
  const parent = { name: t(page.group), path: `/${HUBS[page.group]}` };
  const modified = page.updated
    ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${page.updated}T00:00:00Z`))
    : undefined;
  // The guides that lead here, so the link goes both ways.
  const guides = guidesFor(page.key, page.group === "compare", locale).slice(0, 4);
  const guideCopy = guides.length ? await guideCopies(locale) : null;
  const path = `/${page.slug}`;
  const icons = POINT_ICONS[page.key] ?? [Footprints, Globe, Sun];
  const checked = page.checked
    ? new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${page.checked}-01T00:00:00Z`))
    : "";
  // The products beside TinyFloor: the one this page is about, or both sides of an "X vs Y".
  const others = page.versus
    ? page.versus.map((key) => ({ name: landingByKey(key).competitor ?? "", them: copyOf(key).them ?? {} }))
    : page.competitor && copy.them
      ? [{ name: page.competitor, them: copy.them }]
      : [];
  const compareTitle =
    others.length === 2
      ? t.rich("versusTitle", { a: others[0].name, b: others[1].name, em: quiet })
      : t.rich("compareTitle", { name: page.competitor ?? "", em: quiet });
  const note =
    others.length === 2
      ? t("checkedBothIn", { a: others[0].name, b: others[1].name, date: checked })
      : checked
        ? t("checkedIn", { name: page.competitor ?? "", date: checked })
        : t("checked", { name: page.competitor ?? "" });

  return (
    <MarketingShell path={path} oneTap>
      <JsonLd
        schema={pageGraph({
          locale,
          path,
          name: t(`pages.${page.key}.meta.title`),
          description: t(`pages.${page.key}.meta.description`),
          parents: [parent],
          mainEntity: article ? `${absoluteUrl(locale, path)}#article` : undefined,
          image,
          nodes: [
            // A page with its own long text is an article, written by someone: the guides' author.
            ...(article
              ? [
                  articleNode({
                    locale,
                    path,
                    headline: t(`pages.${page.key}.meta.title`),
                    description: t(`pages.${page.key}.meta.description`),
                    updated: page.updated,
                    image,
                  }),
                ]
              : []),
            faqNode(locale, path, copy.faq),
          ],
        })}
      />

      <header
        className={cn(
          COLUMN,
          "tf-page-start",
          split && "grid items-center gap-10 lg:grid-cols-2 lg:gap-16",
          comparison && "max-w-[970px]",
        )}
      >
        <div className={cn("flex min-w-0 flex-col", !comparison && "items-center text-center", split && "lg:items-start lg:text-start")}>
          <h1
            className={cn(
              "[font-family:var(--tf-serif)] text-balance text-[clamp(2.5rem,6vw,4.75rem)] font-normal leading-[1.04] tracking-[-0.042em] [overflow-wrap:anywhere]",
              (split || comparison) && "tf-split-title",
              feature && "max-w-[23ch]",
              CJK_HEADLINE,
            )}
          >
            {emphasised(t.raw(`pages.${page.key}.title`) as string, locale, "")}
          </h1>
          <p className={cn(LEAD, "mt-5", feature ? "max-w-[40rem] text-balance" : "max-w-[47rem]")}>{copy.subtitle}</p>
          {!comparison && <Joined placement="hero" className="tf-hero-links mt-6 sm:flex-wrap [&_a]:rounded-full [&_a]:whitespace-normal" />}
        </div>
        {page.key === "teamChat" ? (
          <div className={cn(daylight.chatFrame, "mx-auto max-w-[960px]")} role="img" aria-label={copy.subtitle}>
            <ChatPreview />
          </div>
        ) : page.key === "meetingRoom" ? (
          <div className={cn(daylight.sky, "tf-meeting")}>
            <MeetingPreview label={screen?.alt || copy.subtitle} />
          </div>
        ) : image && (
          <div
            className={cn(
              "overflow-hidden rounded-[20px] sm:rounded-[30px]",
              feature && "mx-auto mt-12 max-w-[960px] sm:mt-16",
              screen && "bg-gradient-to-br from-[#dceffb] via-[#e0f5f0] to-[#88d4d7] px-[5%] pt-[4%]",
              page.group === "useCases" && "lg:order-first",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image}
              alt={screen?.alt ?? ""}
              width={1600}
              height={screen ? 1000 : 900}
              fetchPriority="high"
              decoding="async"
              className={cn("block h-auto w-full", screen && "rounded-t-[12px] shadow-[0_8px_36px_#193c512e] sm:rounded-t-[18px]")}
            />
          </div>
        )}
      </header>

      {sections ? (
        <article className={cn(COLUMN, "pb-4", comparison ? "max-w-[970px]" : "max-w-[832px]")}>
          <p className="tf-byline mt-7 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border pb-5 text-[14px] text-muted-foreground">
            <Link href={parent.path} className="font-medium text-foreground hover:underline">{parent.name}</Link>
            <span aria-hidden>·</span>
            <span>{byline(tg("by", { name: AUTHOR.name }))}</span>
            {(modified || checked) && (
              <>
                <span aria-hidden>·</span>
                <time dateTime={page.updated ?? page.checked}>{tg("updated", { date: modified ?? checked })}</time>
              </>
            )}
          </p>
          <div className="[&_h2]:[font-family:var(--tf-serif)] [&>section:first-child]:pt-10">
            <ArticleSections sections={sections} />
          </div>
        </article>
      ) : (
        <Points
          items={(copy.points ?? []).map((point, index) => {
            const Icon = icons[index % icons.length];
            return { icon: <Icon />, title: point.title, body: point.body };
          })}
        />
      )}

      {others.length > 0 && <Compare title={compareTitle} note={note} others={others} t={t} />}

      {comparison && (
        <div className={cn(COLUMN, "mt-10 flex justify-center")}>
          <Joined placement="hero" className="tf-hero-links sm:flex-wrap [&_a]:rounded-full [&_a]:whitespace-normal" />
        </div>
      )}

      {/* The home page's three moments, for a page without its own article. */}
      {!article && <FloorMoments className={SECTION_GAP} />}

      <div className={SECTION}>
        <Questions items={copy.faq} title={t.rich("faqTitle", { em: quiet })} />
      </div>

      <FromTheBlog posts={postsForPage(page.key, locale).slice(0, 3)} locale={locale} />

      {guideCopy && (
        <section className={cn(COLUMN, "pb-24 sm:pb-32")}>
          <h2 className={cn(H2, CJK_HEADLINE, "[font-family:var(--tf-serif)] text-center")}>{t.rich("guidesTitle", { em: quiet })}</h2>
          <ul className="tf-bookmarks mx-auto grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
            {guides.map((guide) => (
              <li key={guide.slug}>
                <GuideCard guide={guide} title={guideCopy[guide.key].label} description={guideCopy[guide.key].meta.description} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={cn(COLUMN, "pb-24 sm:pb-32")}>
        <h2 className={cn(H2, CJK_HEADLINE, "[font-family:var(--tf-serif)] text-center")}>{t.rich("relatedTitle", { em: quiet })}</h2>
        <div className="mx-auto mt-12 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {/* The page's own group first, then the others; each shows a few and leads to its index for the rest. */}
          {[page.group, ...LANDING_GROUPS.filter((group) => group !== page.group)].map((group) => (
            <nav key={group} aria-label={t(group)}>
              <p className="[font-family:var(--tf-serif)] text-[26px] leading-tight tracking-[-0.03em]">{t(group)}</p>
              <ul className="mt-4 divide-y divide-border border-t border-border">
                {(group === page.group ? relatedLandings(page, 3) : LANDINGS.filter((other) => other.group === group).slice(0, 3)).map(
                  (other) => (
                    <li key={other.slug}>
                      <Link
                        href={`/${other.slug}`}
                        className="group flex items-center justify-between gap-3 py-3.5 text-[15px] text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t(`pages.${other.key}.label`)}
                        <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
                      </Link>
                    </li>
                  ))}
                <li>
                  <Link
                    href={`/${HUBS[group]}`}
                    aria-label={`${t("all")} · ${t(group)}`}
                    className="flex items-center gap-1.5 py-3 text-[14px] font-medium text-foreground hover:underline"
                  >
                    {t("all")}
                    <ArrowRight className="size-3.5 rtl:rotate-180" />
                  </Link>
                </li>
              </ul>
            </nav>
          ))}
        </div>
      </section>

      <Closing />
    </MarketingShell>
  );
}

type Translate = Awaited<ReturnType<typeof getTranslations<"landings">>>;

/** The gap above a section: the same rhythm on every page written for a search. */
const SECTION_GAP = "mt-24 sm:mt-32";
const SECTION = "pt-24 sm:pt-32";

/**
 * The page's three reasons, as cards under the hero: an icon, a short claim,
 * a line or two. They carry the page's own argument, so they sit first.
 */
function Points({ items }: { items: Array<{ icon: ReactNode; title: string; body: string }> }) {
  return (
    <section className={cn(COLUMN, SECTION)}>
      <ul className="mx-auto grid max-w-[1040px] gap-3 md:grid-cols-3">
        {items.map((one) => (
          <li key={one.title} className="flex flex-col border-t border-border py-6 sm:pe-6">
            <span className="flex size-11 items-center justify-center rounded-[14px] bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.06)] [&_svg]:size-5 [corner-shape:squircle]">
              {one.icon}
            </span>
            <h2 className="mt-5 [font-family:var(--tf-serif)] text-[28px] leading-tight tracking-[-0.025em]">{one.title}</h2>
            <p className="mt-2 text-[15px] leading-[1.6] text-muted-foreground">{one.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A single table, with an independently scrollable viewport on narrow screens. */
function Compare({
  title,
  note,
  others,
  t,
}: {
  title: ReactNode;
  note: string;
  others: Array<{ name: string; them: Partial<Record<Row, string>> }>;
  t: Translate;
}) {
  const rows = COMPARE_ROWS.filter((row) => others.every((other) => other.them[row]));
  if (!rows.length) return null;
  return (
    <section className={cn(COLUMN, SECTION)}>
      <h2 id="comparison" className={cn(H2, CJK_HEADLINE, "mx-auto max-w-[23ch] text-center [font-family:var(--tf-serif)]")}>{title}</h2>
      <div
        className="mx-auto mt-10 max-w-[960px] overflow-x-auto rounded-[22px] border border-border focus-visible:outline-2 focus-visible:outline-offset-4"
        role="region"
        aria-labelledby="comparison"
        tabIndex={0}
      >
        <table
          aria-labelledby="comparison"
          aria-describedby="comparison-note"
          className={cn(
            "w-full table-fixed border-collapse text-start text-[15px] leading-relaxed [overflow-wrap:anywhere] [&_th]:text-start [&_th]:font-medium [&_th]:p-4 [&_td]:p-4 sm:[&_th]:p-5 sm:[&_td]:p-5",
            others.length === 1 ? "min-w-[33rem]" : "min-w-[45rem]",
          )}
        >
          <thead>
            <tr>
              <td className="w-[24%]" />
              <th scope="col" className="bg-[#edf3ff] text-[#14171c]">
                <span className="inline-flex items-center gap-2"><Logo size={22} />TinyFloor</span>
              </th>
              {others.map((other) => <th key={other.name} scope="col">{other.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row} className="border-t border-border align-top">
                <th scope="row">{t(`rows.${row}`)}</th>
                <td className="bg-[#f4f7ff] text-[#14171c]">{t(`us.${row}`)}</td>
                {others.map((other) => (
                  <td key={other.name} className="text-muted-foreground">{other.them[row]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p id="comparison-note" className="mx-auto mt-4 max-w-[960px] text-[13px] text-muted-foreground">{note}</p>
    </section>
  );
}
