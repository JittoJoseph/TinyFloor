import { localeCodes } from "web-shared/lib/i18n/routing";
import { localePath } from "web-shared/lib/seo";
import { hasPage } from "@/lib/tools/catalog";

// The same route modules own content, metadata and parameter lists for both builds.
// Redirects belong to the Worker. og-render is a developer-only utility.
const modules = import.meta.glob(
  ["../src/app/*/**/page.tsx", "!../src/app/*/{people,rooms,og-render}/page.tsx", "!../src/app/*/*rest*/page.tsx"],
  { eager: true },
);
export const templates = Object.fromEntries(Object.entries(modules).map(([file, mod]) => [file.split("/").slice(4, -1).join("/"), mod]));

export async function routes() {
  const result = [];
  const seen = new Set();
  for (const locale of localeCodes) {
    for (const [key, mod] of Object.entries(templates)) {
      const variants = mod.generateStaticParams ? await mod.generateStaticParams({ params: { locale } }) : [{}];
      for (const args of variants) {
        const path =
          "/" +
          key.replace(/\[(\w+)\]/g, (_, param) => {
            if (!args[param]) throw new Error("Missing route parameter for " + key);
            return args[param];
          });
        if (!hasPage(path, locale)) continue;
        const route = key === "missing" ? "cdn-cgi/_pages/" + locale + "/missing" : localePath(locale, path).slice(1);
        if (seen.has(route)) throw new Error("Duplicate route /" + route);
        seen.add(route);
        result.push({ params: { route: route || undefined }, props: { locale, key, path, args } });
      }
    }
  }
  if (!seen.has("") || !seen.has("pricing") || !seen.has("ar/help")) throw new Error("Missing marketing routes");
  return result;
}
