const KEY = "tf-desktop-release";
const KEEP_MS = 60 * 60_000;

export type Release = { version: string; windows: string | null };
export type Platform = "windows" | "mac" | "other";

export function currentPlatform(): Platform {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }).userAgentData;
  const name = (data?.platform || navigator.platform || navigator.userAgent).toLowerCase();
  const mobile = data?.mobile || /android|iphone|ipad|mobile/i.test(navigator.userAgent) || (name.includes("mac") && navigator.maxTouchPoints > 1);
  return mobile ? "other" : name.includes("win") ? "windows" : name.includes("mac") ? "mac" : "other";
}

/** Use only the official repo's installer URL, including when restoring the cached release. */
export async function latestRelease(fallback: string, signal?: AbortSignal): Promise<Release | null> {
  const url = new URL(fallback);
  if (url.origin !== "https://github.com" || !/^\/[^/]+\/[^/]+\/releases\/latest$/.test(url.pathname)) return null;
  const installer = (href?: string | null) =>
    href && href.startsWith(fallback.replace(/latest$/, "download/")) && href.endsWith("-setup.exe") ? href : null;
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as (Release & { at: number }) | null;
    if (kept && typeof kept.version === "string" && Date.now() - kept.at < KEEP_MS) {
      return { version: kept.version, windows: installer(kept.windows) };
    }
  } catch {
    // Session storage can be unavailable in a private tab.
  }
  const response = await fetch("https://api.github.com/repos" + url.pathname, {
    signal,
    headers: { accept: "application/vnd.github+json" },
  });
  if (!response.ok) return null;
  const body: { tag_name?: string; assets?: { browser_download_url: string }[] } = await response.json();
  if (!body.tag_name) return null;
  const found: Release = {
    version: body.tag_name.replace(/^desktop-v/, ""),
    windows: body.assets?.map((asset) => installer(asset.browser_download_url)).find(Boolean) ?? null,
  };
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...found, at: Date.now() }));
  } catch {
    // Use the current response without caching it.
  }
  return found;
}
