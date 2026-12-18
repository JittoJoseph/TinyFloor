"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useLocale } from "next-intl";
import { track } from "web-shared/lib/analytics";
import { isDesktopApp } from "web-shared/lib/desktop";
import { siteHref } from "web-shared/lib/site";

/** A browser on a computer: inside the desktop app it's installed already, and a phone has no app to install. */
function onComputerBrowser(): boolean {
  if (isDesktopApp()) return false;
  const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  const ua = navigator.userAgent;
  // An iPad asks for the desktop site, as a Mac with a touch screen.
  const tablet = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  return !data?.mobile && !/Android|iPhone|iPad|iPod|Mobile/.test(ua) && !tablet;
}

const never = () => () => {};

/** Opens the site's download page in a new tab, from a menu; null where there's nothing to install. */
export function useInstall(from: string): (() => void) | null {
  const locale = useLocale();
  const offered = useSyncExternalStore(never, onComputerBrowser, () => false);
  const open = useCallback(() => {
    track("download_page_opened", { from });
    window.open(siteHref(locale, "/download"), "_blank", "noopener");
  }, [locale, from]);
  return offered ? open : null;
}
