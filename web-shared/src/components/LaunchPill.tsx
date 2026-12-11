"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { track } from "../lib/analytics";
import { cn } from "../lib/utils";

/** The Product Hunt launch: its page, and the day it is on (12:01 AM to 11:59 PM Pacific). */
const LAUNCH_URL = "https://www.producthunt.com/products/tinyfloor";
const FROM = Date.parse("2026-12-12T08:01:00Z");
const UNTIL = Date.parse("2026-12-13T08:00:00Z");

const live = () => {
  const now = Date.now();
  return now >= FROM && now < UNTIL;
};
const never = () => () => {};

/**
 * A link to the Product Hunt launch, for its day only, in a corner of the site
 * and the demo office (`className` places it). Nothing on the server: whether
 * it is that day is the visitor's clock's to say.
 */
export function LaunchPill({ place, className }: { place: "site" | "demo"; className?: string }) {
  const t = useTranslations("launch");
  const on = useSyncExternalStore(never, live, () => false);
  if (!on) return null;

  return (
    <a
      href={LAUNCH_URL}
      target="_blank"
      rel="noopener"
      onClick={() => track("producthunt_clicked", { place })}
      className={cn(
        "group flex h-10 items-center gap-2.5 rounded-full border border-white/10 bg-[#18181a]/95 p-1 text-[13.5px] font-medium text-[#f4f4f2] shadow-[0_1px_2px_rgb(0_0_0/0.3),0_14px_36px_-14px_rgb(0_0_0/0.7)] backdrop-blur-md transition-colors hover:border-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60",
        className,
      )}
    >
      <svg width="28" height="28" viewBox="0 0 40 40" aria-hidden className="shrink-0">
        <circle cx="20" cy="20" r="20" fill="#FF6154" />
        <path fill="#fff" d="M22.667 20H17v-6h5.667a3 3 0 0 1 0 6zm0-10H13v20h4v-6h5.667a7 7 0 1 0 0-14z" />
      </svg>
      <span className="whitespace-nowrap">{t("live")}</span>
      <span className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#f4f4f2] px-3 font-semibold text-[#111] transition-colors group-hover:bg-white">
        {t("support")}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="rtl:-scale-x-100">
          <path d="M7 7h10v10" />
          <path d="M7 17 17 7" />
        </svg>
      </span>
    </a>
  );
}
