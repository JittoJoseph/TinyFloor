"use client";

import { useEffect, useState } from "react";
import { SOCIALS } from "web-shared/lib/site";

/** Where every release is listed: the download falls back to it until the newest one is known. */
export const RELEASES_URL = `${SOCIALS.github}/releases/latest`;
const LATEST_API = `https://api.github.com/repos/${new URL(SOCIALS.github).pathname.slice(1)}/releases/latest`;
const KEY = "tf-desktop-release";
const KEEP_MS = 60 * 60_000;

export type Release = { version: string; windows: string | null };
export type Platform = "windows" | "mac" | "other";

/**
 * The newest desktop release on GitHub, asked once an hour at most (the API
 * allows a visitor 60 questions an hour): its version and its Windows
 * installer. Null until known, and stays null if GitHub doesn't answer, so
 * the button keeps pointing at the releases page.
 */
export function useLatestRelease(): Release | null {
  const [release, setRelease] = useState<Release | null>(null);
  useEffect(() => {
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as (Release & { at: number }) | null;
      if (kept && Date.now() - kept.at < KEEP_MS) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only there once the page is in a browser
        setRelease(kept);
        return;
      }
    } catch {}
    const controller = new AbortController();
    fetch(LATEST_API, { signal: controller.signal, headers: { accept: "application/vnd.github+json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { tag_name?: string; assets?: Array<{ name: string; browser_download_url: string }> } | null) => {
        if (!body?.tag_name) return;
        const found: Release = {
          version: body.tag_name.replace(/^desktop-v/, ""),
          windows: body.assets?.find((asset) => asset.name.endsWith("-setup.exe"))?.browser_download_url ?? null,
        };
        setRelease(found);
        try {
          sessionStorage.setItem(KEY, JSON.stringify({ ...found, at: Date.now() }));
        } catch {}
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return release;
}

/** The visitor's computer, as far as the browser says: Windows until it says otherwise, so the page is built for it. */
export function usePlatform(): Platform {
  const [platform, setPlatform] = useState<Platform>("windows");
  useEffect(() => {
    const data = (navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }).userAgentData;
    const name = (data?.platform || navigator.platform || navigator.userAgent).toLowerCase();
    const mobile = data?.mobile ?? /android|iphone|ipad|mobile/i.test(navigator.userAgent);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once the page is in a browser
    setPlatform(mobile ? "other" : name.includes("win") ? "windows" : name.includes("mac") ? "mac" : "other");
  }, []);
  return platform;
}
