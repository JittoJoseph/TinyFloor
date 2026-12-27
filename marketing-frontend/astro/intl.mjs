import { AsyncLocalStorage } from "node:async_hooks";
import { createTranslator } from "use-intl";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const context = new AsyncLocalStorage();
const cache = new Map();
function dictionary(locale) {
  const dictionaries = import.meta.env.DEV ? context.getStore()?.dictionaries || new Map() : cache;
  if (!dictionaries.has(locale)) {
    const load = (root) => JSON.parse(readFileSync(resolve(root, "messages", locale + ".json"), "utf8"));
    const own = { ...load("../web-shared"), ...load(".") };
    dictionaries.set(locale, locale === "en" ? own : merge(dictionary("en"), own));
  }
  return dictionaries.get(locale);
}
function merge(base, override) {
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = value && typeof value === "object" && !Array.isArray(value) && base[key] ? merge(base[key], value) : value;
  }
  return result;
}
export const perPage = (locale, path, fn) => context.run({ locale, path, translators: new Map(), dictionaries: new Map() }, fn);
export const currentLocale = () => context.getStore().locale;
export const currentPath = () => context.getStore().path;
export const getLocale = async () => currentLocale();
export function translatorFor(options) {
  const { namespace, locale = currentLocale() } = typeof options === "string" ? { namespace: options } : options || {};
  const page = context.getStore();
  const key = locale + "/" + (namespace || "");
  if (page?.translators.has(key)) return page.translators.get(key);
  const translator = createTranslator({
    locale,
    namespace,
    messages: dictionary(locale),
    timeZone: "UTC",
    onError(error) {
      throw new Error(locale + " " + (page?.path || "") + " " + error.message, { cause: error });
    },
  });
  page?.translators.set(key, translator);
  return translator;
}
export const getTranslations = async (options) => translatorFor(options);
export const defineRouting = (config) => config;
export function setRequestLocale(locale) {
  if (locale !== currentLocale()) throw new Error("Translation context mismatch");
}
export function notFound() {
  throw new Error("Unpublished marketing route: " + currentPath());
}

// The shared TSX templates import these names from next-intl and next/navigation.
export { currentLocale as useLocale, currentPath as usePathname, translatorFor as useTranslations };
