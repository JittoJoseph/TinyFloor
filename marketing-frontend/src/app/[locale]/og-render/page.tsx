import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { PEOPLE } from "@/components/floor/scenes";
import { Face, FaceStack } from "web-shared/components/ui/Face";
import { LANDINGS } from "web-shared/lib/landings";
import { cn } from "web-shared/lib/utils";
import { emphasised } from "@/lib/words";

import { notFound } from "next/navigation";

export const metadata = { robots: { index: false } };

/** Draws a page's social card at 1200 by 630, for scripts/pictures.mjs to photograph. Only in development. */
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ page?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const { page = "home" } = await searchParams;
  const t = await getTranslations();
  const landing = LANDINGS.find((one) => one.slug === page);
  const raw =
    page === "home"
      ? // The home page's own headline, its second half in the brand colour as on the page.
        `${t.raw("homepage.hero.title")}${locale === "ja" || locale === "zh" ? "" : " "}<em>${t.raw("homepage.hero.muted")}</em>`
      : page === "lobby"
        ? t("home.hero.secondary")
        : page === "invite"
          ? t("metadata.inviteFallbackTitle").replace("TinyFloor", "<em>TinyFloor</em>")
          : page === "neutral"
            ? ""
            : (t.raw(`landings.pages.${landing!.key}.title` as "home.hero.title") as string);
  const title = raw ? emphasised(String(raw), locale, "text-brand") : null;
  // An invite shows someone arriving; every other card, the floor as it is.
  const over =
    page === "invite" ? (
      <span className="flex h-12 items-center gap-2.5 rounded-full border border-border bg-card pe-5 ps-1.5 text-[16px] font-medium shadow-float [--face-ring:var(--ui-card)]">
        {/* Someone new: not one of the people already on the floor. */}
        <Face seed="nora-3" size={36} />
        {t("home.steps.walkedIn", { name: "Nora" })}
      </span>
    ) : null;
  return (
    <div id="card" className="relative h-[630px] w-[1200px] overflow-hidden bg-background font-(family-name:--font-body) text-foreground">
      <Split title={title} over={over} />
    </div>
  );
}

function Mark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-3 text-[30px] font-bold tracking-[-0.02em]", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon-192.png" alt="" className="size-11 rounded-[12px]" />
      TinyFloor
    </span>
  );
}

function Split({ title, over }: { title: ReactNode; over: ReactNode | null }) {
  return (
    <div className="grid h-full grid-cols-[560px_1fr]">
      <div className="flex flex-col justify-between p-16">
        <Mark />
        {title ? (
          <p className="text-balance text-[56px] font-bold leading-[1.04] tracking-[-0.035em] [:lang(ja)_&]:tracking-normal [:lang(ko)_&]:tracking-normal [:lang(zh)_&]:tracking-normal">{title}</p>
        ) : (
          <p className="text-balance text-[56px] font-bold leading-[1.04] tracking-[-0.035em]">
            A virtual office <span className="text-brand">for focused teams.</span>
          </p>
        )}
        <div className="flex items-center gap-3 text-[20px] text-muted-foreground [--face-ring:var(--ui-background)]">
          <FaceStack seeds={Object.values(PEOPLE).map((one) => one.id)} size={34} max={5} />
          tinyfloor.com
        </div>
      </div>
      <div className="relative p-5 ps-0">
        {/* The floor itself, photographed from the app (the home page's picture of Campus). */}
        <div className="relative h-full w-full overflow-hidden rounded-[28px] bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/home/floor-still.webp" alt="" className="h-full w-full origin-[68%_60%] scale-[1.45] object-cover object-[62%_55%]" />
          {over && <div className="absolute inset-x-0 bottom-8 flex justify-center">{over}</div>}
        </div>
      </div>
    </div>
  );
}
