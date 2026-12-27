"use client";

import { useEffect, useState } from "react";
import { SOCIALS } from "web-shared/lib/site";
import { currentPlatform, latestRelease, type Platform, type Release } from "../../../astro/integrations/release";

export type { Platform, Release };

/** Until GitHub answers, the link goes to the release listing on the official repository. */
export const RELEASES_URL = `${SOCIALS.github}/releases/latest`;

export function useLatestRelease(): Release | null {
  const [release, setRelease] = useState<Release | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void latestRelease(RELEASES_URL, controller.signal).then(setRelease).catch(() => {});
    return () => controller.abort();
  }, []);
  return release;
}

export function usePlatform(): Platform {
  const [platform, setPlatform] = useState<Platform>("windows");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- navigator is available after hydration
    setPlatform(currentPlatform());
  }, []);
  return platform;
}
