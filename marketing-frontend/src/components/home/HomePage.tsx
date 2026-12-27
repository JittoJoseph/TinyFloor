/* eslint-disable @next/next/no-img-element -- Pre-sized WebP files served directly from the static Worker. */
import type { CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { DoorOpen, Hand, Headphones, Lock, SourceCode } from "web-shared/components/ui/icons";
import { SOCIALS } from "web-shared/lib/site";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { LatestPosts } from "@/components/blog/FromTheBlog";
import { GitHubMark } from "./SiteFooter";
import { MarketingShell, Questions } from "./Blocks";
import { Laurel } from "./Laurel";
import { OfficePricing } from "./OfficePricing";
import { ChatPreview, MeetingPreview } from "./ProductPreviews";
import { CountryNames } from "./CountryNames";
import { Actions, DaylightClosing } from "./Lawn";
import s from "./Daylight.module.css";

// Desk positions in the layout builder's desktop and phone exports, in source pixels.
const occupants = [
  { name: "Tom", x: 592, y: 130, mx: 208, my: 130, above: true },
  { name: "Maya", x: 272, y: 536, mx: 112, my: 415, busy: true },
  { name: "Nia", x: 689, y: 470, mx: 364, my: 455, above: true },
  { name: "Clara", x: 784, y: 536, mx: 496, my: 415 },
  { name: "Jae", x: 784, y: 696, mx: 624, my: 575 },
];

function Lawn() {
  const t = useTranslations("homepage.hero");
  const locale = useLocale();
  return (
    <section className={s.hero}>
      {/* Start phone and large-screen images from HTML, not HTTP hints.
          Mobile preload scanners can start at 980px before the viewport is resolved.
          Native lazy selection keeps that speculative pass from fetching a second
          floor. On tablets the visible picture loads directly at high priority. */}
      <link
        rel="preload"
        as="image"
        type="image/webp"
        imageSrcSet="/daylight/office-mobile.webp"
        media="(max-width: 639px)"
      />
      <link
        rel="preload"
        as="image"
        type="image/webp"
        imageSrcSet="/daylight/office.webp"
        media="(min-width: 1024px)"
        fetchPriority="high"
      />
      {/* On narrow screens let CSS discover the fonts after the first
          stylesheet transfer, leaving room for the floor and lawn. */}
      <link rel="preload" as="font" type="font/woff2" href="/daylight/newsreader.woff2" media="(min-width: 1024px)" crossOrigin="anonymous" />
      <link rel="preload" as="font" type="font/woff2" href="/fonts/geist-v5-latin.woff2" media="(min-width: 1024px)" crossOrigin="anonymous" />
      <link
        rel="preload"
        as="image"
        type="image/avif"
        imageSrcSet="/daylight/lawn-small.avif"
        media="(max-width: 760px)"
      />
      <link rel="preload" as="image" type="image/avif" imageSrcSet="/daylight/lawn.avif" media="(min-width: 1024px)" fetchPriority="high" />
      <div className={s.intro}>
        <h2>
          {t("title")} {t("muted")}
        </h2>
        <p>{t("body")}</p>
        <Actions />
      </div>
      <div className={s.garden}>
        <div className={s.office}>
          <picture>
            <source media="(max-width: 639px)" srcSet="/daylight/office-mobile.webp" width="736" height="768" />
            <img
              src="/daylight/office.webp"
              loading="lazy"
              alt={locale === "en" ? "TinyFloor office floor with team desks, availability and a shared meeting room" : ""}
              width="1184"
              height="832"
              fetchPriority="high"
            />
          </picture>
          <div className={s.people} aria-hidden="true" dir="ltr">
            {occupants.map(({ name, x, y, mx, my, above, busy }) => (
              <span
                key={name}
                className={s.person}
                data-above={above}
                data-busy={busy}
                style={
                  {
                    "--x": (x / 1184) * 100 + "%",
                    "--y": (y / 832) * 100 + "%",
                    "--mx": (mx / 736) * 100 + "%",
                    "--my": (my / 768) * 100 + "%",
                  } as CSSProperties
                }
              >
                {name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Trust() {
  const t = useTranslations("homepage");
  return (
    <section className={s.trust}>
      <div data-reveal-laurel="">
        <Laurel className={s.laurel}>
          <span className={s.stars} aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => (
              <svg
                key={i}
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              >
                <path d="M12 2.8l2.75 5.6 6.15.9-4.45 4.33 1.05 6.12L12 16.86l-5.5 2.9 1.05-6.13L3.1 9.3l6.15-.9z" />
              </svg>
            ))}
          </span>
          <strong>{t("trust.title")}</strong>
        </Laurel>
      </div>
      <h2>{t("countries.label")}</h2>
      <CountryNames />
      <img
        src="/daylight/earth.webp"
        width="720"
        height="110"
        loading="lazy"
        decoding="async"
        fetchPriority="low"
        alt=""
        className={s.earth}
      />
    </section>
  );
}

function Chat() {
  const t = useTranslations("homepage.chat");
  return (
    <section id="chat" className={s.chat}>
      <h2>
        <Link href="/team-chat">{t("title")}</Link>
      </h2>
      <p>{t("body")}</p>
      <Link className={s.chatFrame} href="/team-chat" aria-label={t("more")}>
        <ChatPreview />
      </Link>
    </section>
  );
}

function Details() {
  const t = useTranslations("homepage.extras");
  const english = useLocale() === "en";
  return (
    <section id="little-things" className={s.details}>
      <h2>{t("title")}</h2>
      {english ? (
        <div className={s.lines} data-motion="">
          <p>
            Send a{" "}
            <span className={s.wave}>
              <Hand size={21} aria-hidden /> wave
            </span>{" "}
            or start a{" "}
            <span className={s.jam}>
              <i aria-hidden="true">
                <svg viewBox="0 0 24 24" aria-hidden width="20" height="20" fill="#1bc65f">
                  <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
                </svg>
              </i>{" "}
              Spotify Jam
            </span>{" "}
            with the team.
          </p>
          <p>
            Switch to{" "}
            <Link href="/team-presence" className={s.phones}>
              <i aria-hidden="true">
                <Headphones aria-hidden size={21} />
              </i>{" "}
              Heads down
            </Link>{" "}
            for a quiet hour.
          </p>
          <p>
            Even your{" "}
            <span className={s.agent}>
              <svg
                aria-hidden
                width="21"
                height="21"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M12 7V4M2 12v4m20-4v4" />
                <path className={s.eyes} d="M9 12v2m6-2v2" />
                <rect x="5" y="7" width="14" height="13" rx="4" />
                <circle cx="12" cy="3" r="1" />
              </svg>{" "}
              AI agent
            </span>{" "}
            gets a desk.
          </p>
        </div>
      ) : (
        <p className={s.translated}>{t.rich("text", { b: (text) => <strong>{text}</strong> })}</p>
      )}
    </section>
  );
}

function Room() {
  const t = useTranslations("homepage.meet");
  const english = useLocale() === "en";
  return (
    <section id="meet" className={s.meeting}>
      <div className={s.description}>
        <h2>{t("title")}</h2>
        <div>
          <p>{t("body")}</p>
          <Link className={s.more} href="/virtual-meeting-room">
            {t("more")} <span aria-hidden>→</span>
          </Link>
        </div>
      </div>
      <div className={s.sky}>
        <MeetingPreview
          label={english ? "Design review with a shared screen and four teammates in a TinyFloor meeting room" : t("meeting")}
        />
      </div>
    </section>
  );
}

function Source() {
  const t = useTranslations("homepage.open");
  const label = useTranslations("homepage.source");
  return (
    <section id="source" className={s.source}>
      <div className={s.haze}>
        <h2>{t("title")}</h2>
        <p>{t("body")}</p>
        <a href={SOCIALS.github} className={s.primary}>
          <GitHubMark className="size-5" />
          {label("star")}
        </a>
      </div>
      <ul>
        {(["members", "calls", "code"] as const).map((key, i) => {
          const Icon = [DoorOpen, Lock, SourceCode][i];
          return (
            <li key={key}>
              <Icon aria-hidden size={24} />
              <h3>{t(`facts.${key}.title`)}</h3>
              <p>{t(`facts.${key}.body`)}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function HomePage({ faqs }: { faqs: Array<{ q: string; a: string }> }) {
  const t = useTranslations("faq");
  const english = useLocale() === "en";
  return (
    <MarketingShell oneTap>
      <div className={s.home}>
        <Lawn />
        <Trust />
        <Chat />
        <Details />
        <Room />
        <OfficePricing />
        <Source />
        <Questions
          items={faqs}
          reveal={false}
          title={t.rich("title", { em: (words) => words })}
          more={
            english ? (
              <>
                Still deciding?{" "}
                <Link href="/guides/best-virtual-office-software" className="underline underline-offset-4">
                  Compare virtual office software
                </Link>{" "}
                or{" "}
                <Link href="/help" className="underline underline-offset-4">
                  visit the help center
                </Link>
                .
              </>
            ) : undefined
          }
        />
        <LatestPosts />
        <DaylightClosing />
      </div>
    </MarketingShell>
  );
}
