"use client";

import type { ComponentProps } from "react";
import type { UrlObject } from "node:url";
import { useLocale } from "next-intl";
import { createNavigation } from "next-intl/navigation";
import { routing, type Locale } from "web-shared/lib/i18n/routing";

const { getPathname } = createNavigation(routing);

/**
 * A plain link to one of the site's pages, in the reader's language (or
 * `locale`). The pages are files Cloudflare serves from its cache, so a click
 * loads the next one whole; Next's in-page navigation would ask the same
 * address for its data, which isn't there.
 */
export function PageAnchor({ href, locale, ...props }: Omit<ComponentProps<"a">, "href"> & { href: string | UrlObject; locale?: string }) {
  const current = useLocale();
  const target = (locale || current) as Locale;
  if (typeof href === "string") {
    // Elsewhere (another site, mail), or a place on this page: as it is.
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) return <a {...props} href={href} />;
    const [path, hash] = href.split("#");
    return <a {...props} href={`${getPathname({ href: path || "/", locale: target })}${hash ? `#${hash}` : ""}`} />;
  }
  const query = Object.fromEntries(Object.entries(href.query && typeof href.query === "object" ? href.query : {}).filter(([, value]) => value != null)) as Record<string, string>;
  const path = getPathname({ href: { pathname: href.pathname ?? "/", query }, locale: target });
  return <a {...props} href={`${path}${href.hash ? (href.hash.startsWith("#") ? href.hash : `#${href.hash}`) : ""}`} />;
}
