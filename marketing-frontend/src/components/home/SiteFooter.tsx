import { getLocale, getTranslations } from "next-intl/server";
import { ArrowRight, ChevronDown, Globe } from "web-shared/components/ui/icons";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { locales, type Locale } from "web-shared/lib/i18n/routing";
import { GUIDES_PATH, guidePath } from "web-shared/lib/guides";
import { BLOG_LOCALES, BLOG_PATH } from "@/lib/blog";
import { blogUi } from "@/lib/blog-copy";
import { guideCopies } from "@/lib/guide-copy";
import { TOOLS_PATH, hasPage } from "@/lib/tools/catalog";
import { FEW_TOOL_NAMES } from "@/lib/tools/hub-copy";
import { HUBS, LANDINGS, landingByKey, type Landing, type LandingGroup } from "web-shared/lib/landings";
import { SOCIALS, STATUS_URL, SUPPORT_EMAIL } from "web-shared/lib/site";
import { FooterGroups } from "./FooterGroups";
import { Wordmark } from "./Wordmark";
import { TOP_ALTERNATIVES, TOP_TOOLS, topGuidesIn } from "./HomeNav";

const GITHUB_PATH =
  "M12 .3a12 12 0 0 0-3.8 23.38c.6.11.82-.26.82-.58l-.01-2.04c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.09-.74.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.61-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.6 4.6 0 0 1 1.23 3.22c0 4.61-2.81 5.62-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .32.21.7.82.58A12 12 0 0 0 12 .3";

/** GitHub's mark, for the home page's open-source card. */
export function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d={GITHUB_PATH} />
    </svg>
  );
}

const ELSEWHERE = [
  { label: "GitHub", href: SOCIALS.github },
  { label: "LinkedIn", href: SOCIALS.linkedin },
  { label: "X", href: SOCIALS.x },
];

type FooterLink = { label: string; href: string; all?: boolean };

/**
 * The footer, in three bands. The mark, the one line and the company's
 * accounts; then six columns (the product, teams, use cases, comparisons,
 * guides, free tools), each ending with its index so every page a crawler
 * should know is one hop away; then one quiet row for the company and the
 * fine print and the language.
 */
export async function SiteFooter({ path = "/" }: { path?: string }) {
  const t = await getTranslations("home.footer");
  const tn = await getTranslations("home.nav");
  const tl = await getTranslations("landings");
  const tg = await getTranslations("guides");
  const locale = await getLocale();
  const current = locales.find((one) => one.code === locale) ?? locales[0];
  const guides = await guideCopies(locale);
  const blog = BLOG_LOCALES.includes(locale as Locale) ? await blogUi(locale) : null;

  const label = (page: Landing) =>
    page.competitor || page.product ? t("vs", { name: (page.competitor ?? page.product)! }) : tl(`pages.${page.key}.label`);
  const pagesOf = (group: LandingGroup): FooterLink[] => [
    ...LANDINGS.filter((page) => page.group === group).map((page) => ({ label: label(page), href: `/${page.slug}` })),
    { label: tl("all"), href: `/${HUBS[group]}`, all: true },
  ];
  const toolName = (tool: (typeof TOP_TOOLS)[number]) => (tool.name ? t(tool.name) : (FEW_TOOL_NAMES[locale as Locale]?.[tool.path] ?? ""));

  const columns: Array<{ title: string; links: FooterLink[] }> = [
    {
      title: t("product"),
      links: [
        ...pagesOf("features").filter((link) => !link.all),
        { label: tn("pricing"), href: "/pricing" },
        { label: t("download"), href: "/download" },
        { label: t("lobby"), href: "/lobby" },
        { label: tl("all"), href: `/${HUBS.features}`, all: true },
      ],
    },
    { title: tl("teams"), links: pagesOf("teams") },
    { title: tl("useCases"), links: pagesOf("useCases") },
    {
      title: t("compare"),
      links: [
        ...TOP_ALTERNATIVES.map(landingByKey).map((page) => ({ label: label(page), href: `/${page.slug}` })),
        { label: tl("all"), href: `/${HUBS.compare}`, all: true },
      ],
    },
    {
      title: tg("label"),
      links: [
        ...topGuidesIn(locale).map((guide) => ({ label: guides[guide.key].label, href: guidePath(guide) })),
        { label: tg("all"), href: GUIDES_PATH, all: true },
      ],
    },
    {
      title: t("tools"),
      links: [
        ...TOP_TOOLS.filter((tool) => toolName(tool)).map((tool) => ({ label: toolName(tool), href: tool.path })),
        { label: tl("all"), href: TOOLS_PATH, all: true },
      ],
    },
  ];

  const company: FooterLink[] = [
    { label: t("about"), href: "/about" },
    { label: t("howItWorks"), href: "/how-it-works" },
    { label: t("facts"), href: "/facts" },
    { label: t("help"), href: "/help" },
    { label: t("changelog"), href: "/changelog" },
    { label: t("status"), href: STATUS_URL },
    // The blog, in the languages it has posts in (lib/blog).
    ...(blog ? [{ label: blog.label, href: BLOG_PATH }] : []),
    { label: t("contact"), href: `mailto:${SUPPORT_EMAIL}` },
    { label: t("faq"), href: "/#faq" },
    { label: t("privacy"), href: "/privacy" },
    { label: t("terms"), href: "/terms" },
    { label: t("refunds"), href: "/refunds" },
    { label: t("credits"), href: "/credits.txt" },
  ];

  return (
    <footer className="bg-white pb-10 pt-14 text-foreground sm:pb-12 sm:pt-14">
      <div className="mx-auto w-full max-w-[1200px] px-5 sm:px-8">
        <div className="flex flex-col gap-5 border-b border-neutral-200 pb-8 sm:flex-row sm:items-center sm:justify-between sm:pb-10">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-10">
            <Link href="/" className="flex w-fit">
              <Wordmark />
            </Link>
            <p className="text-[16px] leading-snug tracking-[-0.015em] text-neutral-600">{t("tagline")}</p>
          </div>
          <ul className="flex shrink-0 items-center gap-6 text-[14px] font-medium">
            {ELSEWHERE.map((link) => (
              <li key={link.href}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className="py-2 underline-offset-4 hover:underline">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <FooterGroups>
          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title} className="min-w-0 max-sm:not-last:border-b max-sm:border-neutral-200">
              <p className="hidden sm:block text-[21px] leading-[1.15] tracking-[-0.04em] [font-family:var(--tf-serif)] sm:text-[23px]">
                {column.title}
              </p>
              <details open className="group/column">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 text-[21px] leading-tight tracking-[-0.035em] [font-family:var(--tf-serif)] sm:hidden [&::-webkit-details-marker]:hidden">
                  {column.title}
                  <ChevronDown aria-hidden className="size-4 motion-safe:transition-transform group-open/column:rotate-180" />
                </summary>
                <ul className="flex flex-col pb-4 sm:mt-4 sm:gap-2.5 sm:pb-0 text-[14px] leading-[1.45] tracking-[-0.01em] text-neutral-600">
                  {column.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="group/link inline-flex max-sm:min-h-11 items-center gap-1 transition-colors hover:text-black"
                      >
                        {link.label}
                        {link.all && (
                          <ArrowRight
                            className="size-3 shrink-0 motion-safe:transition-transform motion-safe:group-hover/link:translate-x-0.5 rtl:rotate-180 rtl:motion-safe:group-hover/link:-translate-x-0.5"
                            aria-hidden
                          />
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            </nav>
          ))}
        </FooterGroups>

        <div className="flex flex-col gap-5 border-t border-neutral-200 pt-7 lg:flex-row lg:items-start lg:justify-between">
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-3 max-sm:[&_a]:py-2 text-[14px] text-neutral-600 lg:pt-1.5">
            {company.map((link) => (
              <li key={link.href}>
                {/* A mail address, a text file and the status page aren't our pages: no locale in front of them. */}
                {/^(mailto:|https:)/.test(link.href) || link.href.endsWith(".txt") ? (
                  <a href={link.href} className="transition-colors hover:text-foreground">
                    {link.label}
                  </a>
                ) : (
                  <Link href={link.href} className="transition-colors hover:text-foreground">
                    {link.label}
                  </Link>
                )}
              </li>
            ))}
            <li className="basis-full text-[13px] text-neutral-500">{t("rights", { year: new Date().getFullYear() })}</li>
          </ul>
          <div className="flex shrink-0 items-center">
            <details className="group relative">
              <summary className="flex min-h-11 sm:min-h-9 cursor-pointer list-none items-center gap-3 text-[14px] font-semibold hover:text-neutral-600 [&::-webkit-details-marker]:hidden">
                <Globe className="size-4" aria-hidden />
                <span className="sr-only">{t("language")}: </span>
                {current.label}
                <ChevronDown className="ms-2 size-3.5 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <ul className="absolute bottom-full start-0 z-10 mb-2 max-h-[min(18rem,60dvh)] w-56 overflow-y-auto overscroll-contain rounded-2xl border border-neutral-200 bg-white p-1.5 shadow-float lg:start-auto lg:end-0">
                {locales.map((one) => (
                  <li key={one.code}>
                    {/* A page not written in that language (some free tools) leads to its home instead. */}
                    <Link
                      href={hasPage(path, one.code) ? path : "/"}
                      locale={one.code}
                      hrefLang={one.code}
                      aria-current={one.code === locale ? "true" : undefined}
                      className="flex min-h-10 items-center justify-between gap-2 rounded-[10px] px-2.5 text-[13px] text-foreground hover:bg-muted aria-[current]:font-semibold [corner-shape:squircle]"
                    >
                      <span dir={one.dir}>{one.label}</span>
                      {one.label !== one.enName && <span className="text-[12px] text-faint">{one.enName}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      </div>
    </footer>
  );
}
