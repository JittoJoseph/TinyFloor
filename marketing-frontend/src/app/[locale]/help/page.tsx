import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { HelpDirectory } from "@/components/help/Help";
import { JsonLd } from "web-shared/components/JsonLd";
import { pageGraph } from "web-shared/lib/structured-data";
import { HELP_LOCALES, HELP_PATH, HELP_UPDATED, helpCopy, helpIn } from "@/lib/help";
import { translatedMetadata, translatedPage } from "@/lib/translatedPage";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const copy = await helpCopy(locale);
  return translatedMetadata({ locale, locales: HELP_LOCALES, path: HELP_PATH, title: copy.title, description: copy.description });
}

/** Every question in the help center (lib/help.ts), by topic, each linking to its own page. */
export default async function HelpPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const copy = await helpCopy(locale);
  const articles = await helpIn(locale);
  const page = await translatedPage(locale, HELP_LOCALES, HELP_UPDATED);
  return (
    <>
      <JsonLd
        schema={pageGraph({
          locale: page.language,
          path: HELP_PATH,
          name: copy.title,
          description: copy.description,
          type: "CollectionPage",
        })}
      />
      <HelpDirectory copy={copy} articles={articles} page={page} />
    </>
  );
}
