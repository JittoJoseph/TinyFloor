"use client";

import { Download } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { cn } from "web-shared/lib/utils";
import { INK, STONE } from "@/components/home/pills";
import { RELEASES_URL, useLatestRelease, usePlatform } from "./DesktopRelease";

/**
 * The hero's two ways in. On Windows (and before the browser says what it
 * is) the download leads; on a Mac or a phone, where there's no app yet, the
 * office in the browser leads and the Windows download comes second. The
 * installer is the newest release's, found on GitHub when the page opens.
 */
export type ActionWords = {
  windows: string;
  browser: string;
  requirements: string;
  /** With `{version}` where the release's version goes. */
  requirementsVersion: string;
  macSoon: string;
};

const LOOK = { lead: cn(INK, "shine"), other: STONE };

export function DownloadActions({ words, className }: { words: ActionWords; className?: string }) {
  const platform = usePlatform();
  const release = useLatestRelease();
  const windowsFirst = platform === "windows";

  const download = (
    <a
      href={release?.windows ?? RELEASES_URL}
      onClick={() => track("desktop_download", { platform, version: release?.version ?? null })}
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

  return (
    <div className={cn("flex flex-col items-center", className)}>
      <div className="flex w-full max-w-[22rem] flex-col gap-2.5 sm:w-auto sm:max-w-none sm:flex-row">
        {windowsFirst ? download : browser}
        {windowsFirst ? browser : download}
      </div>
      <p className="mt-5 min-h-[1.5em] text-[14px] text-muted-foreground">
        {platform === "mac" ? words.macSoon : release ? words.requirementsVersion.replace("{version}", release.version) : words.requirements}
      </p>
    </div>
  );
}

/** A platform card's download: the same installer, as the card's white button. */
export function WindowsDownload({ label, className }: { label: string; className?: string }) {
  const release = useLatestRelease();
  return (
    <a
      href={release?.windows ?? RELEASES_URL}
      onClick={() => track("desktop_download", { platform: "card", version: release?.version ?? null })}
      className={className ?? STONE}
    >
      <Download className="size-[18px]" />
      {label}
    </a>
  );
}
