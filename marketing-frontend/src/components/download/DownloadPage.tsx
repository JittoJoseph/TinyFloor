import type { CSSProperties, ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Globe } from "web-shared/components/ui/icons";
import { Avatar } from "web-shared/components/Avatar";
import { Logo } from "web-shared/components/app/Logo";
import { SOCIALS } from "web-shared/lib/site";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { cn } from "web-shared/lib/utils";
import { PEOPLE } from "@/components/floor/scenes";
import { ANCHOR, CJK_HEADLINE, COLUMN, MarketingShell, Questions } from "@/components/home/Blocks";
import { Clay, lit, type Tone } from "@/components/home/ColorStage";
import { HeroFilm } from "@/components/home/HeroFilm";
import { PANEL_SECTION, Stage, Words } from "@/components/home/HomeSections";
import { PILL_SHAPE } from "@/components/home/pills";
import { rise } from "@/components/home/Split";
import { DownloadActions, WindowsDownload } from "./DownloadActions";

/** Where the code signing policy is linked to (the SignPath application, the release notes). */
export const SIGNING_ANCHOR = "code-signing-policy";

/**
 * The desktop app's page, laid out the way Discord's is and built from the
 * home page's pieces: the download over the app's window on a desktop of
 * the page's colour, then what the app adds, each on its own colour
 * (the tray, then the notifications), the computers it opens on as three
 * colour cards, the questions, and the code signing policy the installer is
 * published under.
 */
export function DownloadPage() {
  const t = useTranslations("downloadPage");
  const tq = useTranslations("downloadFaq");
  return (
    <MarketingShell path="/download">
      <Hero />

      <section className={cn(COLUMN, PANEL_SECTION, "pt-16 sm:pt-24")}>
        <Stage
          tone="mint"
          words={<Words title={t("tray.title")} body={t("tray.body")} />}
          block="flex h-[300px] flex-col justify-end px-0 pt-0 sm:h-[360px] sm:px-0 sm:pt-0 lg:h-[460px]"
          card="rounded-none bg-transparent shadow-none"
          clay={<Clay name="object-mug" className="-end-3 -top-8 w-24 rotate-[6deg] sm:-end-8 sm:-top-12 sm:w-32 xl:-end-12" />}
        >
          <TrayScene />
        </Stage>
      </section>

      <section className={cn(COLUMN, PANEL_SECTION)}>
        <Stage
          tone="coral"
          flip
          words={<Words title={t("alerts.title")} body={t("alerts.body")} />}
          block="flex h-[300px] flex-col justify-end px-0 pt-0 sm:h-[360px] sm:px-0 sm:pt-0 lg:h-[460px]"
          card="rounded-none bg-transparent shadow-none"
          clay={<Clay name="object-bubbles" className="-start-3 -top-9 w-24 -rotate-[8deg] sm:-start-8 sm:-top-12 sm:w-32 xl:-start-12" />}
        >
          <AlertScene emma={t("alerts.emma")} sam={t("alerts.sam")} />
        </Stage>
      </section>

      <Platforms />

      <div className="pt-20 sm:pt-28">
        <Questions items={tq.raw("items") as Array<{ q: string; a: string }>} title={t("faqTitle")} />
      </div>

      <SigningPolicy />
    </MarketingShell>
  );
}

/**
 * The top, set the way the home page's is: the words and the download on the
 * page itself, and under them the app as it is on a computer, its window on
 * a desktop of the page's colour with Windows' taskbar along its foot.
 */
function Hero() {
  const t = useTranslations("downloadPage");
  const th = useTranslations("homepage.hero");
  return (
    <section className={cn(COLUMN, "pt-28 sm:pt-36")}>
      <div className="flex flex-col items-center text-center">
        <h1
          className={cn(
            "max-w-[16ch] text-balance text-[40px] font-normal leading-[1.04] tracking-[-0.045em] min-[400px]:text-[44px] sm:text-[60px] lg:max-w-none lg:text-[64px]",
            CJK_HEADLINE,
          )}
        >
          {t("title")} <span className="text-foreground/55 max-lg:block">{t("muted")}</span>
        </h1>
        <p className="mt-6 max-w-[34rem] text-balance text-[16px] leading-[1.6] text-muted-foreground sm:text-[18px]">{t("body")}</p>
        <DownloadActions
          className="mt-9"
          words={{
            windows: t("windows"),
            browser: t("browser"),
            requirements: t("requirements"),
            requirementsVersion: t.raw("requirementsVersion") as string,
            macSoon: t("macSoon"),
          }}
        />
      </div>
      <div
        data-reveal
        style={{ ...lit("blurple"), ...(rise(120, { y: 32 }) as CSSProperties) }}
        className="mt-12 overflow-hidden rounded-[24px] [corner-shape:squircle] sm:mt-14 sm:rounded-[40px]"
      >
        <div className="px-3 pb-4 pt-5 sm:px-14 sm:pb-9 sm:pt-12 lg:px-20">
          <AppWindow>
            <HeroFilm label={th("film")} />
          </AppWindow>
        </div>
        <Taskbar running />
      </div>
    </section>
  );
}

/** The app as Windows draws it: a title bar with the logo, its name and the three buttons, over the app. */
function AppWindow({ children }: { children: ReactNode }) {
  const button = "flex h-7 w-8 items-center justify-center sm:h-9 sm:w-11";
  return (
    <div className="overflow-hidden rounded-[8px] bg-[#202022] shadow-[0_30px_80px_-20px_rgb(0_0_0/0.55)] ring-1 ring-black/20 sm:rounded-[12px]" dir="ltr">
      <div className="flex h-7 items-center gap-2 ps-3 text-[11px] text-white/75 sm:h-9 sm:text-[12px]">
        <Logo size={14} />
        TinyFloor
        {/* Minimise, maximise and close, as Windows 11 draws them. */}
        <span className="ms-auto flex items-center text-white/60" aria-hidden>
          <span className={button}>
            <span className="h-px w-2.5 bg-current" />
          </span>
          <span className={button}>
            <span className="size-2.5 rounded-[2px] border border-current" />
          </span>
          <span className={button}>
            <svg viewBox="0 0 10 10" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="1">
              <path d="M1 1l8 8M9 1L1 9" />
            </svg>
          </span>
        </span>
      </div>
      {children}
    </div>
  );
}

/**
 * Windows' taskbar: Start and the app in the middle, the app marked as
 * running while its window is open, and in the corner the tray's arrow, the
 * app's tray icon (lit while its menu is open), the network, the sound and
 * the clock. It runs left to right in every language, as Windows does.
 */
function Taskbar({ running = false, menu = false }: { running?: boolean; menu?: boolean }) {
  const slot = "flex size-8 items-center justify-center rounded-[6px]";
  return (
    <div className="relative flex h-12 items-center justify-end gap-1 border-t border-white/10 bg-[#1c1c1e]/90 px-3 text-white/80 backdrop-blur sm:px-5" dir="ltr">
      <span className="absolute inset-y-0 left-1/2 hidden -translate-x-1/2 items-center gap-1 sm:flex" aria-hidden>
        <span className={cn(slot, "size-10")}>
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="#4cc2ff">
            <path d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z" />
          </svg>
        </span>
        <span className={cn(slot, "relative size-10", running && "bg-white/[0.08]")}>
          <Logo size={20} />
          {running && <span className="absolute bottom-0.5 h-[3px] w-4 rounded-full bg-[#4cc2ff]" />}
        </span>
      </span>
      <span className={slot}>
        <ChevronDown className="size-3.5 rotate-180" />
      </span>
      <span className={cn(slot, menu && "bg-white/10")}>
        <Logo size={16} />
      </span>
      <span className={cn(slot, "hidden min-[360px]:flex")} aria-hidden>
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M2 6.5a8.5 8.5 0 0 1 12 0M4.2 8.8a5.3 5.3 0 0 1 7.6 0M6.4 11a2.2 2.2 0 0 1 3.2 0" />
        </svg>
      </span>
      <span className={cn(slot, "hidden min-[360px]:flex")} aria-hidden>
        <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
          <path d="M2.5 6h2.5l3.5-3v10l-3.5-3H2.5zM11 5.5a3.5 3.5 0 0 1 0 5" />
        </svg>
      </span>
      <span className="ms-2 flex flex-col items-end text-[11px] leading-[1.35] tabular-nums text-white/90">
        <span>9:02 AM</span>
        <span className="text-white/70">12/9/2026</span>
      </span>
    </div>
  );
}

/** The tray's menu, open over the taskbar: the app's own items, in English as the app has them. */
function TrayScene() {
  const item = "flex h-8 items-center gap-2.5 rounded-[4px] px-2.5";
  return (
    <div className="flex flex-col font-sans" dir="ltr">
      <div className="flex justify-end px-5 pb-3 sm:px-10">
        <div
          data-reveal
          style={rise(80, { y: 16 })}
          className="w-[230px] rounded-[8px] border border-white/10 bg-[#2b2b2d]/95 p-1 text-[13px] text-white shadow-[0_16px_40px_-10px_rgb(0_0_0/0.55)] backdrop-blur"
        >
          <div className={item}>Open TinyFloor</div>
          <div className="my-1 h-px bg-white/10" />
          <div className={cn(item, "bg-white/[0.07]")}>
            <Check className="size-3.5" />
            Start at login
          </div>
          <div className={cn(item, "ps-8")}>Check for updates</div>
          <div className="my-1 h-px bg-white/10" />
          <div className={cn(item, "ps-8")}>Quit TinyFloor</div>
        </div>
      </div>
      <Taskbar menu />
    </div>
  );
}

/** Two of the office's messages as Windows shows them, stacked over the taskbar's corner, which stays on the right in every language. */
function AlertScene({ emma, sam }: { emma: string; sam: string }) {
  const alerts = [
    { who: PEOPLE.sam, line: sam, delay: 60 },
    { who: PEOPLE.emma, line: emma, delay: 160 },
  ];
  return (
    <div className="flex flex-col" dir="ltr">
      <div className="flex flex-col items-end gap-2 px-4 pb-3 sm:px-8">
        {alerts.map(({ who, line, delay }) => (
          <div
            key={who.name}
            data-reveal
            style={rise(delay, { y: 16 })}
            className="w-full max-w-[340px] rounded-[10px] border border-white/10 bg-[#2b2b2d]/95 p-3.5 text-white shadow-[0_16px_40px_-10px_rgb(0_0_0/0.5)] backdrop-blur"
          >
            <p className="flex items-center gap-2 text-[11.5px] text-white/70" dir="ltr">
              <Logo size={13} />
              TinyFloor
            </p>
            <div className="mt-2.5 flex items-start gap-3">
              <Avatar id={who.id} character={who.character} size={34} />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold leading-tight">{who.name}</p>
                <p dir="auto" className="mt-1 text-[13px] leading-snug text-white/80">{line}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
      <Taskbar />
    </div>
  );
}

/** What sits on each colour: white, or ink on the light ones. */
const ON: Record<Tone, { text: string; quiet: string; button: string; quietButton: string }> = {
  blurple: { text: "text-white", quiet: "text-white/80", button: "bg-white text-[#20245e] hover:bg-white/90", quietButton: "bg-white/15 text-white" },
  coral: { text: "text-white", quiet: "text-white/85", button: "bg-white text-[#6b1d12] hover:bg-white/90", quietButton: "bg-white/15 text-white" },
  mint: { text: "text-[#06281f]", quiet: "text-[#06281f]/75", button: "bg-[#06281f] text-white hover:bg-[#06281f]/85", quietButton: "bg-[#06281f]/10" },
  sun: { text: "text-[#2b1d00]", quiet: "text-[#2b1d00]/75", button: "bg-[#2b1d00] text-white hover:bg-[#2b1d00]/85", quietButton: "bg-[#2b1d00]/10" },
};

/** Each computer the office opens on, as a card of its own colour: Windows to download, the Mac to come, any browser now. */
function Platforms() {
  const t = useTranslations("downloadPage.platforms");
  const cards: Array<{ key: "windows" | "mac" | "browser"; tone: Tone; mark: ReactNode }> = [
    { key: "windows", tone: "blurple", mark: <WindowsMark /> },
    { key: "mac", tone: "sun", mark: <AppleMark /> },
    { key: "browser", tone: "mint", mark: <Globe /> },
  ];
  return (
    <section className={cn(COLUMN, "pt-20 sm:pt-28")}>
      <div className="mx-auto max-w-[40rem] text-center">
        <h2
          data-reveal-words
          className={cn("text-balance text-[30px] font-normal leading-[1.08] tracking-[-0.04em] min-[400px]:text-[34px] sm:text-[52px] sm:leading-[1.04]", CJK_HEADLINE)}
        >
          {t("title")}
          <span className="block text-muted-foreground/75">{t("muted")}</span>
        </h2>
      </div>
      <div className="mt-12 grid gap-3 sm:mt-16 md:grid-cols-3">
        {cards.map((card, i) => {
          const on = ON[card.tone];
          return (
            <div
              key={card.key}
              data-reveal
              style={{ ...lit(card.tone), ...(rise(60 * i, { y: 20 }) as CSSProperties) }}
              className={cn("flex min-h-[260px] flex-col rounded-[30px] p-7 [corner-shape:squircle] sm:min-h-[300px] sm:p-8", on.text)}
            >
              <span className="flex size-14 items-center justify-center rounded-[18px] bg-white/20 [corner-shape:squircle] [&_svg]:size-7">{card.mark}</span>
              <h3 className="mt-auto pt-10 text-[26px] font-medium tracking-[-0.03em]">{t(`${card.key}.name`)}</h3>
              <p className={cn("mt-1.5 text-[15px] leading-[1.5]", on.quiet)}>{t(`${card.key}.line`)}</p>
              <div className="mt-7">
                {card.key === "windows" ? (
                  <WindowsDownload label={t("download")} className={cn(PILL_SHAPE, on.button)} />
                ) : card.key === "browser" ? (
                  <Link href="/home" data-cta="download-card" className={cn(PILL_SHAPE, on.button)}>
                    {t("open")}
                  </Link>
                ) : (
                  <span className={cn(PILL_SHAPE, "cursor-default", on.quietButton)}>{t("soon")}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Who builds, reviews and approves each release, and what the app sends where: the policy the installer is signed under. */
function SigningPolicy() {
  const t = useTranslations("downloadPage.signing");
  return (
    <section id={SIGNING_ANCHOR} className={cn(COLUMN, ANCHOR, "pb-20 sm:pb-28")}>
      <div className="mx-auto max-w-[44rem] border-t border-border pt-12">
        <h2 className="text-[22px] font-normal tracking-[-0.03em] sm:text-[26px]">{t("title")}</h2>
        <div className="mt-5 space-y-4 text-[15px] leading-[1.65] text-muted-foreground">
          <p>{t.rich("signpath", { io: linkTo("https://signpath.io"), foundation: linkTo("https://signpath.org") })}</p>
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
