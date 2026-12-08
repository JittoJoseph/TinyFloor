import { createElement, type ComponentProps } from "react";
import { createNavigation } from "next-intl/navigation";
import { routing } from "web-shared/lib/i18n/routing";
import { APP_PATH } from "web-shared/lib/site";
import { AppAnchor } from "./AppAnchor";
import { PageAnchor } from "./PageAnchor";

/**
 * The site's locale-aware navigation. Each app has its own (the app's is plain);
 * shared components import "@/lib/i18n/navigation" and get this one here, so
 * every link on the site's pages, shared components' too, goes the same way.
 */
const navigation = createNavigation(routing);
export const { redirect, permanentRedirect, usePathname, useRouter } = navigation;

/**
 * A plain link to one of the site's pages, or, for the app's (the lobby,
 * signing in, making an office), to the app's address, in the reader's
 * language either way. Next's own (prefetching, replacing, scrolling) is
 * never used: the site's pages are files, loaded whole (PageAnchor).
 */
export function Link({ href, locale, ...rest }: ComponentProps<typeof navigation.Link>) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { prefetch, replace, scroll, shallow, passHref, legacyBehavior, onNavigate, ...props } = rest;
  if (typeof href === "string" && APP_PATH.test(href)) return createElement(AppAnchor, { ...props, href, locale });
  return createElement(PageAnchor, { ...props, href, locale });
}
