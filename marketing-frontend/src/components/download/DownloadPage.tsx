import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Bell, Clock, Globe, KeyRound, Minimize2, Refresh } from "web-shared/components/ui/icons";
import { SOCIALS } from "web-shared/lib/site";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { cn } from "web-shared/lib/utils";
import { ANCHOR, CJK_HEADLINE, COLUMN, Closing, Heading, LEAD, MarketingShell, Notes, Questions, STONE } from "@/components/home/Blocks";
import { DownloadActions, WindowsDownload } from "./DownloadActions";

/** Where the code signing policy is linked to (the SignPath application, the release notes). */
export const SIGNING_ANCHOR = "code-signing-policy";

/**
 * The desktop app's page, the way Discord lays its own out: the download
 * for the visitor's computer up top, what the app adds to the office in the
 * browser, each platform side by side, the questions, and the code signing
 * policy the signed installer is published under.
 */
export function DownloadPage() {
  const t = useTranslations("downloadPage");
  const tq = useTranslations("downloadFaq");
  return (
    <MarketingShell path="/download">
      <section className={cn(COLUMN, "pb-24 pt-32 sm:pb-36 sm:pt-44")}>
        <div className="flex flex-col items-center text-center">
          <h1
            className={cn(
              "max-w-[16ch] text-balance text-[40px] font-normal leading-[1.04] tracking-[-0.045em] min-[400px]:text-[44px] sm:text-[64px] lg:text-[72px]",
              CJK_HEADLINE,
            )}
          >
            {t("title")}
            <span className="block text-foreground/55">{t("muted")}</span>
          </h1>
          <p className={cn(LEAD, "mt-7 max-w-[34rem] text-balance")}>{t("body")}</p>
          <DownloadActions
            className="mt-10"
            words={{
              windows: t("windows"),
              browser: t("browser"),
              requirements: t("requirements"),
              requirementsVersion: t.raw("requirementsVersion") as string,
              macSoon: t("macSoon"),
            }}
          />
        </div>
      </section>

      <section className={cn(COLUMN, "pb-28 sm:pb-40")}>
        <Heading title={t("notes.title")} muted={t("notes.muted")} />
        <Notes
          className="mt-14 sm:mt-20"
          items={(
            [
              { key: "startup", icon: <Clock /> },
              { key: "tray", icon: <Minimize2 /> },
              { key: "notifications", icon: <Bell /> },
              { key: "updates", icon: <Refresh /> },
              { key: "account", icon: <KeyRound /> },
              { key: "browser", icon: <Globe /> },
            ] as const
          ).map((one) => ({ icon: one.icon, title: t(`notes.${one.key}.title`), body: t(`notes.${one.key}.body`) }))}
        />
      </section>

      <Platforms />

      <Questions items={tq.raw("items") as Array<{ q: string; a: string }>} title={t("faqTitle")} />

      <SigningPolicy />

      <Closing />
    </MarketingShell>
  );
}

/** Each computer the office opens on, side by side: Windows to download, the Mac to come, any browser now. */
function Platforms() {
  const t = useTranslations("downloadPage.platforms");
  const cards: Array<{ key: "windows" | "mac" | "browser"; mark: ReactNode; action: ReactNode }> = [
    { key: "windows", mark: <WindowsMark />, action: <WindowsDownload label={t("download")} /> },
    { key: "mac", mark: <AppleMark />, action: <span className="inline-flex h-11 items-center text-[15px] text-muted-foreground sm:h-12">{t("soon")}</span> },
    {
      key: "browser",
      mark: <Globe className="size-7" />,
      action: (
        <Link href="/home" data-cta="download-card" className={STONE}>
          {t("open")}
        </Link>
      ),
    },
  ];
  return (
    <section className={cn(COLUMN, "pb-28 sm:pb-40")}>
      <Heading title={t("title")} muted={t("muted")} />
      <div className="mx-auto mt-14 grid max-w-[1040px] gap-3 sm:mt-20 md:grid-cols-3">
        {cards.map((card) => (
          <div key={card.key} className="flex flex-col items-start rounded-[28px] bg-foreground/[0.035] p-7 [corner-shape:squircle] sm:p-8">
            <span className="flex size-12 items-center justify-center text-foreground [&_svg]:size-7">{card.mark}</span>
            <h3 className="mt-8 text-[20px] font-medium tracking-[-0.02em]">{t(`${card.key}.name`)}</h3>
            <p className="mt-1.5 text-[14.5px] leading-[1.55] text-muted-foreground">{t(`${card.key}.line`)}</p>
            <div className="mt-8">{card.action}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Who builds, reviews and approves each release, and what the app sends where: the policy the installer is signed under. */
function SigningPolicy() {
  const t = useTranslations("downloadPage.signing");
  return (
    <section id={SIGNING_ANCHOR} className={cn(COLUMN, ANCHOR, "pb-28 sm:pb-40")}>
      <div className="mx-auto max-w-[44rem]">
        <h2 className="text-[24px] font-normal tracking-[-0.03em] sm:text-[28px]">{t("title")}</h2>
        <div className="mt-6 space-y-4 text-[15.5px] leading-[1.65] text-muted-foreground">
          <p>{t.rich("build", { repo: linkTo(SOCIALS.github), actions: linkTo(`${SOCIALS.github}/actions/workflows/desktop.yml`) })}</p>
          <p>{t.rich("team", { person: linkTo("https://github.com/JittoJoseph") })}</p>
          <p>{t.rich("privacy", { privacy: linkTo("/privacy") })}</p>
        </div>
      </div>
    </section>
  );
}

/** A rich message's link: the site's own pages through SiteLink, the rest in a new tab. */
function linkTo(href: string) {
  const className = "text-foreground underline underline-offset-4 hover:no-underline";
  return function LinkedWords(chunks: ReactNode) {
    return href.startsWith("/") ? (
      <Link href={href} className={className}>
        {chunks}
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noopener" className={className}>
        {chunks}
      </a>
    );
  };
}

function WindowsMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 5.1 10.4 4v7.2H3V5.1Zm8.4-1.2L21 2.5v8.7h-9.6V3.9ZM3 12.8h7.4V20L3 18.9v-6.1Zm8.4 0H21v8.7l-9.6-1.4v-7.3Z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.1-1.2 2.9-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.4-1-2.4-3.9ZM14 5.5c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.6 2.8-1.4Z" />
    </svg>
  );
}
