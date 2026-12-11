import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { pageMetadata } from "web-shared/lib/seo";
import { absoluteUrl, faqNode, pageGraph } from "web-shared/lib/structured-data";
import { JsonLd } from "web-shared/components/JsonLd";
import { MICROSOFT_STORE } from "web-shared/lib/site";
import { DownloadPage } from "@/components/download/DownloadPage";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "downloadPage.meta" });
  return pageMetadata({ locale, path: "/download", title: t("title"), description: t("description") });
}

export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const t = await getTranslations("downloadPage");
  const tq = await getTranslations("downloadFaq");
  // The app as software to install, for search engines and assistants asked where to get it.
  const app = {
    "@type": "SoftwareApplication",
    "@id": `${absoluteUrl(locale, "/download")}#desktop`,
    name: "TinyFloor for Windows",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Windows 10, Windows 11",
    url: absoluteUrl(locale, "/download"),
    downloadUrl: MICROSOFT_STORE.installer,
    installUrl: MICROSOFT_STORE.page,
    sameAs: [MICROSOFT_STORE.page],
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
  return (
    <>
      <JsonLd
        schema={pageGraph({
          locale,
          path: "/download",
          name: t("meta.title"),
          description: t("meta.description"),
          mainEntity: `${absoluteUrl(locale, "/download")}#desktop`,
          nodes: [app, faqNode(locale, "/download", tq.raw("items") as Array<{ q: string; a: string }>)],
        })}
      />
      <DownloadPage />
    </>
  );
}
