import type { CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "web-shared/lib/utils";
import { SOCIALS } from "web-shared/lib/site";
import { CJK_HEADLINE, COLUMN, Joined, LEAD } from "./Blocks";
import { HeroFilm } from "./HeroFilm";
import { Laurel } from "./Laurel";
import { GitHubMark } from "./SiteFooter";
import { Split } from "./Split";
import { Star } from "./HomeSections";

/*
 * The home page's first screen, on the nav's own edges: the name and what it
 * is, what it does, the two ways in and why to trust it in one column on the
 * left, and the app running beside them.
 */
export function HomeHero() {
  const t = useTranslations("homepage.hero");
  const locale = useLocale();
  const line = `${t("title")}${locale === "ja" || locale === "zh" ? "" : " "}${t("muted")}`;
  // One headline at one size: the name, then what it is, a shade lighter.
  const headline = (
    <h1
      className={cn(
        "words-now text-balance font-medium tracking-[-0.045em] text-[38px] leading-[1.07] min-[400px]:text-[42px] sm:text-[52px] xl:text-[56px] [:lang(ja)_&]:font-normal [:lang(ko)_&]:font-normal [:lang(zh)_&]:font-normal",
        CJK_HEADLINE,
      )}
    >
      <span className="block">
        <Split text="TinyFloor" />
      </span>{" "}
      <span className="block text-foreground/50">
        <Split text={line} from={1} />
      </span>
    </h1>
  );
  const text = (
    <div>
      {headline}
      <p className={cn(LEAD, "rise mt-5 max-w-[34rem] sm:mt-6")} style={{ "--d": "120ms" } as CSSProperties}>
        {t("body")}
      </p>
      <Joined placement="hero" className="rise mt-8" style={{ "--d": "180ms" } as CSSProperties} />
      <Proof className="mt-8" />
    </div>
  );
  return (
    <section className="overflow-x-clip">
      <div className={cn(COLUMN, "pt-28 sm:pt-36 lg:pb-8 lg:pt-32")}>
        <div className="grid w-full gap-12 lg:grid-cols-[minmax(0,35rem)_minmax(0,1fr)] lg:items-center lg:gap-14 xl:grid-cols-[minmax(0,37rem)_minmax(0,1fr)]">
          {text}
          {/*
            The app beside the words, running off the right edge of the page,
            cropped from the left so the rail and the floor show at a size the
            name tags can be read. Its dark shell is the window's own frame, so
            nothing goes around it but a shadow (and, on the dark page, the
            faintest edge so the shell doesn't sink into it).
          */}
          <div
            className="rise lg:w-[calc(100%+max(2rem,(100vw-1200px)/2+2rem))]"
            style={{ "--d": "220ms", "--rise-y": "28px", "--rise-scale": "0.985" } as CSSProperties}
          >
            <HeroFilm
              label={t("film")}
              className="aspect-[4/3] rounded-[12px] object-left shadow-[0_1px_2px_rgb(0_0_0/0.1),0_20px_50px_-20px_rgb(0_0_0/0.45)] min-[400px]:rounded-[14px] sm:rounded-[20px] sm:shadow-[0_1px_2px_rgb(0_0_0/0.1),0_30px_80px_-24px_rgb(0_0_0/0.45)] lg:aspect-auto lg:h-[clamp(500px,64svh,620px)] lg:rounded-e-none dark:shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_30px_80px_-24px_rgb(0_0_0/0.9)] [corner-shape:squircle]"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Why to trust it, under the buttons: the teams' stars in a laurel, and the code in the open. */
function Proof({ className }: { className?: string }) {
  const trust = useTranslations("homepage.trust");
  const source = useTranslations("homepage.source");
  const open = useTranslations("homepage.open");
  return (
    <div data-reveal-laurel className={cn("rise flex flex-wrap items-center gap-x-5 gap-y-4 sm:gap-x-8", className)} style={{ "--d": "260ms" } as CSSProperties}>
      <Laurel className="gap-2 sm:gap-2.5 [&>svg]:h-10 sm:[&>svg]:h-11">
        <span aria-hidden className="flex items-center gap-0.5 text-[#22c55e]">
          {[0, 1, 2, 3, 4].map((i) => (
            <Star key={i} className="laurel-mark size-3" style={{ "--i": i } as CSSProperties} />
          ))}
        </span>
        <span className="laurel-mark text-[12px] font-semibold tracking-[-0.01em] text-foreground" style={{ "--i": 5 } as CSSProperties}>
          {trust("title")}
        </span>
      </Laurel>
      <a
        href={SOCIALS.github}
        target="_blank"
        rel="noopener noreferrer"
        className="group flex items-center gap-3 rounded-[10px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="grid size-9 place-items-center rounded-full bg-foreground text-background">
          <GitHubMark className="size-[18px]" />
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-[13px] font-medium text-foreground">{source("open")}</span>
          <span className="text-[12.5px] text-muted-foreground transition-colors group-hover:text-foreground">{open("facts.calls.title")}</span>
        </span>
      </a>
    </div>
  );
}
