"use client";

import { Download } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { MICROSOFT_STORE } from "web-shared/lib/site";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { cn } from "web-shared/lib/utils";
import { INK, STONE } from "@/components/home/pills";
import { RELEASES_URL, useLatestRelease, usePlatform } from "./DesktopRelease";

/**
 * The hero's two ways in. On Windows (and before the browser says what it
 * is) the download leads; on a Mac or a phone, where there's no app yet, the
 * office in the browser leads and the Windows download comes second. The
 * download is Microsoft's installer, which installs the app from the Store;
 * the line under it offers the newest release's own installer from GitHub,
 * for computers where the Store is turned off.
 */
export type ActionWords = {
  windows: string;
  browser: string;
  /** With `<direct>…</direct>` around the words that link the installer on GitHub. */
  requirements: string;
  macSoon: string;
};

const LOOK = { lead: cn(INK, "shine"), other: STONE };

export function DownloadActions({ words, className }: { words: ActionWords; className?: string }) {
  const platform = usePlatform();
  const release = useLatestRelease();
  const windowsFirst = platform === "windows";

  const download = (
    <a
      href={MICROSOFT_STORE.installer}
      data-installer="store"
      onClick={() => track("desktop_download", { platform, source: "store" })}
      className={windowsFirst ? LOOK.lead : LOOK.other}
    >
      <Download className="size-[18px]" />
      {words.windows}
    </a>
  );
  const browser = (
    <Link href="/home" data-cta="download" className={windowsFirst ? LOOK.other : LOOK.lead}>
      {words.browser}
    </Link>
  );
  const [before, direct, after] = words.requirements.split(/<\/?direct>/);

  return (
    <div className={cn("flex flex-col items-center", className)} data-download-mac={words.macSoon}>
      <div className="flex w-full max-w-[22rem] flex-col gap-2.5 sm:w-auto sm:max-w-none sm:flex-row">
        {windowsFirst ? download : browser}
        {windowsFirst ? browser : download}
      </div>
      <p className="mt-5 min-h-[1.5em] text-balance text-[14px] text-muted-foreground">
        {platform === "mac" ? (
          words.macSoon
        ) : (
          <>
            {before}
            {direct && (
              <a
                href={release?.windows ?? RELEASES_URL}
                data-installer="github"
                onClick={() => track("desktop_download", { platform, source: "github", version: release?.version ?? null })}
                className="text-foreground underline underline-offset-4 hover:no-underline"
              >
                {direct}
              </a>
            )}
            {after}
          </>
        )}
      </p>
    </div>
  );
}

/** A platform card's download: Microsoft's installer, as the card's white button. */
export function WindowsDownload({ label, className }: { label: string; className?: string }) {
  return (
    <a
      href={MICROSOFT_STORE.installer}
      data-installer="card"
      onClick={() => track("desktop_download", { platform: "card", source: "store" })}
      className={className ?? STONE}
    >
      <Download className="size-[18px]" />
      {label}
    </a>
  );
}
