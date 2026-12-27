import { track } from "web-shared/lib/analytics";
import { currentPlatform, latestRelease } from "./release";

export function initDownload(root: HTMLElement) {
  const platform = currentPlatform();
  const store = root.querySelector<HTMLAnchorElement>('[data-installer="store"]');
  const browser = root.querySelector<HTMLAnchorElement>('a[data-cta="download"]');
  const direct = root.querySelector<HTMLAnchorElement>('[data-installer="github"]');

  if (platform !== "windows" && store && browser) {
    [store.className, browser.className] = [browser.className, store.className];
    store.before(browser);
  }

  let version: string | null = null;
  if (platform === "mac") {
    const note = root.querySelector("p");
    if (note) note.textContent = root.dataset.downloadMac!;
  } else if (direct) {
    void latestRelease(direct.href)
      .then((release) => {
        if (!release) return;
        version = release.version;
        if (release.windows) direct.href = release.windows;
      })
      .catch(() => {}); // The static link already points to the latest release.
  }

  document.querySelectorAll<HTMLAnchorElement>("a[data-installer]").forEach((link) => {
    link.addEventListener("click", () => {
      const kind = link.dataset.installer;
      track(
        "desktop_download",
        kind === "github" ? { platform, source: "github", version } : { platform: kind === "card" ? "card" : platform, source: "store" },
      );
    });
  });
}
