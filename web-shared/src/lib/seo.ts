import type { Metadata } from "next";
import { SITE_URL, X_HANDLE } from "./site";
import type { Messages } from "next-intl";
import { getTranslations } from "next-intl/server";
import { defaultLocale, localeCodes, type Locale } from "./i18n/routing";
import { GUIDES } from "./guides";
import { LANDINGS } from "./landings";

const SITE_NAME = "TinyFloor";

// Open Graph wants language_TERRITORY; our routing codes are only the language.
const OG_LOCALE: Record<Locale, string> = {
  en: "en_US",
  de: "de_DE",
  fr: "fr_FR",
  es: "es_ES",
  it: "it_IT",
  nl: "nl_NL",
  sv: "sv_SE",
  da: "da_DK",
  no: "nb_NO",
  fi: "fi_FI",
  pt: "pt_BR",
  pl: "pl_PL",
  ja: "ja_JP",
  ko: "ko_KR",
  zh: "zh_CN",
  ru: "ru_RU",
  he: "he_IL",
  ar: "ar_AR",
};

export function ogLocale(locale: string): string {
  return OG_LOCALE[locale as Locale] ?? OG_LOCALE.en;
}

/**
 * Prefix an unprefixed route path with a locale. Mirrors `localePrefix:
 * "as-needed"`: English stays unprefixed, so canonical, hreflang and sitemap
 * URLs match what is actually served.
 */
export function localePath(locale: string, path: string): string {
  if (locale === defaultLocale) return path;
  return `/${locale}${path === "/" ? "" : path}`;
}

/**
 * A page's social card, as an absolute URL (scripts/pictures.mjs draws them): the home page, the
 * lobby and invitations (and an office's own links) have one in every
 * language; the other marketing pages and the guides have an
 * English one, and a card without words stands in for them elsewhere.
 */
export function socialImage(locale: string, path: string): string {
  return `${SITE_URL}${socialImagePath(locale, path)}`;
}

/** The cards are the marketing site's files; the app's pages point there for theirs. */
function socialImagePath(locale: string, path: string): string {
  const code = localeCodes.includes(locale as Locale) ? locale : defaultLocale;
  if (path === "/lobby" || path.startsWith("/lobby/")) return `/og/lobby-${code}.jpg`;
  if (/^\/(invite|office)\//.test(path)) return `/og/invite-${code}.jpg`;
  const slug = path.slice(1);
  if (slug && LANDINGS.some((page) => page.slug === slug)) return code === "en" ? `/og/${slug}.jpg` : "/og/neutral.jpg";
  // A blog post's card is its cover, the same in every language it's written in (marketing-frontend lib/blog).
  const post = path.match(/^\/blog\/([^/]+)$/)?.[1];
  if (post) return `/og/blog-${post}.jpg`;
  const guide = path.match(/^\/guides\/([^/]+)$/)?.[1];
  // A guide's card is its cover, without words, so every language shares it.
  if (guide && GUIDES.some((one) => one.slug === guide)) return `/og/guide-${guide}.jpg`;
  return `/og/home-${code}.jpg`;
}

/** hreflang alternates for every locale the page is written in, plus x-default. */
function languageAlternates(path: string, codes: readonly string[] = localeCodes) {
  return {
    ...Object.fromEntries(codes.map((code) => [code, localePath(code, path)])),
    "x-default": localePath(codes.includes(defaultLocale) ? defaultLocale : codes[0], path),
  };
}

interface PageMetadataInput {
  /** Page title without the brand suffix. Omit for the home page. */
  title?: string;
  description?: string;
  /** Route path WITHOUT the locale prefix, e.g. "/rooms". */
  path: string;
  locale: string;
  /** Keep the page out of search indexes. */
  noindex?: boolean;
  /** OG/Twitter title for pages without a `title` (the home page). */
  socialTitle?: string;
  /** What the social card shows, for people who can't see it. */
  imageAlt?: string;
  /** The languages the page is written in, when it isn't in all of them (some free tools). */
  locales?: readonly string[];
  /** A social card of the page's own (a site path to a 1200 by 630 JPEG), in place of the one its path gets. */
  image?: string;
}

/** How wide a title sets in a search result, in Latin characters: CJK and Hangul count double. */
function titleWidth(title: string): number {
  let width = 0;
  for (const char of title) width += /[ᄀ-ᇿ⺀-鿿가-힯＀-￯]/.test(char) ? 2 : 1;
  return width;
}

/**
 * Per-page metadata: a locale-specific canonical, hreflang alternates and full
 * OG/Twitter blocks. Next merges metadata shallowly, so setting `openGraph`
 * here replaces the root one entirely; the image is referenced again for that.
 */
export function pageMetadata({
  title,
  description,
  path,
  locale,
  noindex = false,
  socialTitle,
  imageAlt,
  locales = localeCodes,
  image: own,
}: PageMetadataInput): Metadata {
  const canonical = localePath(locale, path);
  // A title that already names us (an invite's "Join Northwind on TinyFloor") isn't suffixed again,
  // nor one too long to take " | TinyFloor" and still fit a search result.
  const bare = !!title && (title.includes(SITE_NAME) || titleWidth(title) + SITE_NAME.length + 3 > 60);
  const fullTitle = title ? (bare ? title : `${title} | ${SITE_NAME}`) : socialTitle;
  const image = { url: own ? `${SITE_URL}${own}` : socialImage(locale, path), width: 1200, height: 630, type: "image/jpeg", ...(imageAlt ? { alt: imageAlt } : {}) };

  return {
    ...(title ? { title: bare ? { absolute: title } : title } : {}),
    ...(description ? { description } : {}),
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
    alternates: { canonical, languages: languageAlternates(path, locales) },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      url: canonical,
      ...(fullTitle ? { title: fullTitle } : {}),
      ...(description ? { description } : {}),
      locale: ogLocale(locale),
      alternateLocale: locales
        .filter((code) => code !== locale)
        .map((code) => OG_LOCALE[code as Locale]),
      images: [image],
    },
    twitter: {
      site: X_HANDLE,
      card: "summary_large_image",
      ...(fullTitle ? { title: fullTitle } : {}),
      ...(description ? { description } : {}),
      images: [image],
    },
  };
}

type RouteParams = Record<string, string>;
type MetadataKey = keyof Messages["metadata"];

/**
 * A route's `generateMetadata`, built from keys under the `metadata` messages.
 * Each localized layout declares only what differs: path, copy and indexing.
 */
export function localizedMetadata({
  path,
  title,
  description,
  socialTitle,
  noindex,
}: {
  path: string | ((params: RouteParams) => string);
  title?: MetadataKey;
  description?: MetadataKey;
  socialTitle?: MetadataKey;
  noindex?: boolean;
}) {
  return async ({ params }: { params: Promise<RouteParams> }): Promise<Metadata> => {
    const resolved = await params;
    const t = await getTranslations({
      locale: resolved.locale as Locale,
      namespace: "metadata",
    });
    return pageMetadata({
      path: typeof path === "function" ? path(resolved) : path,
      locale: resolved.locale,
      title: title && t(title),
      description: description && t(description),
      socialTitle: socialTitle && t(socialTitle),
      imageAlt: t("ogAlt"),
      noindex,
    });
  };
}
