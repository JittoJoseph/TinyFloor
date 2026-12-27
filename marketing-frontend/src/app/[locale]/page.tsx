import React from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { localizedMetadata } from "web-shared/lib/seo";
import { MORE_FEATURES, appNode, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { JsonLd } from "web-shared/components/JsonLd";
import type { Locale } from "web-shared/lib/i18n/routing";
import { HomePage } from "@/components/home/HomePage";

type Props = { params: Promise<{ locale: string }> };

export const generateMetadata = localizedMetadata({
  path: "/",
  description: "description",
  socialTitle: "title",
});

export default async function LandingPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations();
  const faqs = t.raw("faq.items") as Array<{ q: string; a: string }>;
  const app = appNode(
    locale,
    t("landing.description"),
    [...(t.raw("landing.features") as string[]), ...MORE_FEATURES.map((key) => t(`home.more.items.${key}.title`))],
  );

  return (
    <>
      <JsonLd
        schema={pageGraph({
          locale,
          path: "/",
          name: t("metadata.title"),
          description: t("metadata.description"),
          crumb: false,
          image: "/daylight/office.webp",
          mainEntity: app["@id"] as string,
          nodes: [app, faqNode(locale, "/", faqs)],
        })}
      />
      <HomePage faqs={faqs} />
    </>
  );
}
