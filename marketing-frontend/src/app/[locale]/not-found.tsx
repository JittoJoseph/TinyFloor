import { getTranslations } from "next-intl/server";
import { SiteLink } from "@/lib/i18n/SiteLink";

// Next serializes this boundary on every page. Keep the illustrated error
// screen in /missing, the localized 404 file the static worker actually serves.
export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="marketing mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      <p>{t("body")}</p>
      <SiteLink href="/" className="rounded-full bg-black px-5 py-3 text-white">
        {t("home")}
      </SiteLink>
    </main>
  );
}
