import { currentLocale } from "./intl.mjs";
import { APP_PATH, appHref } from "web-shared/lib/site";
import { localePath } from "web-shared/lib/seo";

// Every internal link goes to a generated document or the separate app origin.
export function Link({ href, locale = currentLocale(), ...props }) {
  for (const key of ["prefetch", "replace", "scroll", "legacyBehavior", "passHref", "shallow", "onNavigate"]) delete props[key];
  const query =
    typeof href === "string" ? null : new URLSearchParams(Object.entries(href.query || {}).filter(([, v]) => v != null)).toString();
  const target =
    typeof href === "string"
      ? href
      : (href.pathname || "/") + (query ? "?" + query : "") + (href.hash ? "#" + href.hash.replace(/^#/, "") : "");
  let url = target;
  if (APP_PATH.test(target)) url = appHref(locale, target);
  else if (/^\/(?!\/)/.test(target)) {
    const [path] = target.split(/[?#]/);
    url = localePath(locale, path) + target.slice(path.length);
  }
  return <a href={url} {...props} />;
}
