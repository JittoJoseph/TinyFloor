"use client";

import { useEffect } from "react";
import { useLocale } from "next-intl";
import { appHref } from "web-shared/lib/site";
import { startOneTap } from "../../../astro/integrations/one-tap";

/** The standalone Astro client reads this marker. The effect is only for the legacy React build. */
export function GoogleOneTap() {
  const destination = appHref(useLocale(), "/home");
  useEffect(() => startOneTap(destination), [destination]);
  return <span hidden data-one-tap={destination} />;
}
