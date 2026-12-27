import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { HelpAnswer } from "@/components/help/Help";
import { JsonLd } from "web-shared/components/JsonLd";
import { faqNode, pageGraph } from "web-shared/lib/structured-data";
import { HELP_PAGES } from "@/lib/help-pages";
import { HELP_LOCALES, HELP_PATH, HELP_UPDATED, helpBySlug, helpCopy, helpIn, helpPath } from "@/lib/help";
import { translatedMetadata, translatedPage } from "@/lib/translatedPage";

type Props = { params: Promise<{ locale: string; slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return HELP_PAGES.map(({ slug }) => ({ slug }));
}

/** A `[words](/path)` link's words alone, for markup that holds plain text. */
const unlinked = (text: string) => text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!helpBySlug(slug)) return {};
  const answer = (await helpCopy(locale)).articles[slug];
  return translatedMetadata({ locale, locales: HELP_LOCALES, path: `${HELP_PATH}/${slug}`, title: answer.q, description: unlinked(answer.answer) });
}

/**
 * One question about TinyFloor (lib/help.ts), set like How it works: the
 * question as the title, the answer first, then the details and the questions
 * to read next. The answer is the page's FAQ markup too.
 */
export default async function HelpArticlePage({ params }: Props) {
  const { locale, slug } = await params;
  if (!helpBySlug(slug)) notFound();
  setRequestLocale(locale as Locale);
  const copy = await helpCopy(locale);
  const articles = await helpIn(locale);
  const article = articles.find((one) => one.slug === slug);
  if (!article) notFound();
  const page = await translatedPage(locale, HELP_LOCALES, HELP_UPDATED);
  const details = [...(article.paragraphs ?? []), ...(article.items ?? [])];
  return (
    <>
      <JsonLd
        schema={pageGraph({
          locale: page.language,
          path: helpPath(article),
          parents: [{ name: copy.title, path: HELP_PATH }],
          name: article.q,
          description: unlinked(article.answer),
          nodes: [faqNode(page.language, helpPath(article), [{ q: article.q, a: unlinked([article.answer, ...details].join(" ")) }])],
        })}
      />
      <HelpAnswer copy={copy} articles={articles} article={article} page={page} />
    </>
  );
}
