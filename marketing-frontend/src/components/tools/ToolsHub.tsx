import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { Locale } from "web-shared/lib/i18n/routing";
import { pageMetadata } from "web-shared/lib/seo";
import { absoluteUrl, pageGraph } from "web-shared/lib/structured-data";
import { ArrowRight } from "web-shared/components/ui/icons";
import { emphasised } from "@/lib/words";
import { cn } from "web-shared/lib/utils";
import { JsonLd } from "web-shared/components/JsonLd";
import { CJK_HEADLINE, COLUMN, Closing, LEAD, MarketingShell } from "@/components/home/Blocks";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import { illustrationFor } from "@/lib/illustrations";
import { OUT_OF_OFFICE_PATH, STANDUP_PATH, TEAM_BUILDING_PATH, TOOLS_PATH, TWO_TRUTHS_PATH, WOULD_YOU_RATHER_PATH, toolsIn } from "@/lib/tools/catalog";
import { FEW_TOOL_NAMES, TOOLS_HUB } from "@/lib/tools/hub-copy";
import { ICEBREAKERS_PATH, icebreakersIn } from "@/lib/tools/icebreakers";
import { OFFICE_COSTS_PATH, officeCostsIn } from "@/lib/tools/office-costs";
import { TIME_ZONES_PATH, timeZonesIn } from "@/lib/tools/time-zones";
import { outOfOfficeIn } from "@/lib/tools/out-of-office";
import { standupIn } from "@/lib/tools/standup";
import { teamBuildingIn } from "@/lib/tools/team-building";
import { twoTruthsIn } from "@/lib/tools/two-truths";
import { wouldYouRatherIn } from "@/lib/tools/would-you-rather";

type Props = { params: Promise<{ locale: string }> };

export async function toolsMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return pageMetadata({ locale, path: TOOLS_PATH, ...TOOLS_HUB[locale as Locale].meta });
}

/** What each tool's card says in this language: its short name, and its page's own description. */
async function cards(locale: Locale) {
  const t = await getTranslations({ locale, namespace: "home.footer" });
  const few = FEW_TOOL_NAMES[locale];
  const described: Record<string, () => { name: string; description: string } | undefined> = {
    [ICEBREAKERS_PATH]: () => ({ name: t("icebreakers"), description: icebreakersIn(locale).meta.description }),
    [OFFICE_COSTS_PATH]: () => ({ name: t("officeCosts"), description: officeCostsIn(locale).meta.description }),
    [TIME_ZONES_PATH]: () => ({ name: t("timeZones"), description: timeZonesIn(locale).meta.description }),
    [STANDUP_PATH]: () => standupIn(locale) && { name: few[STANDUP_PATH], description: standupIn(locale)!.meta.description },
    [WOULD_YOU_RATHER_PATH]: () => wouldYouRatherIn(locale) && { name: few[WOULD_YOU_RATHER_PATH], description: wouldYouRatherIn(locale)!.meta.description },
    [TWO_TRUTHS_PATH]: () => twoTruthsIn(locale) && { name: few[TWO_TRUTHS_PATH], description: twoTruthsIn(locale)!.meta.description },
    [TEAM_BUILDING_PATH]: () => teamBuildingIn(locale) && { name: few[TEAM_BUILDING_PATH], description: teamBuildingIn(locale)!.meta.description },
    [OUT_OF_OFFICE_PATH]: () => outOfOfficeIn(locale) && { name: few[OUT_OF_OFFICE_PATH], description: outOfOfficeIn(locale)!.meta.description },
  };
  return toolsIn(locale).flatMap((tool) => {
    const card = described[tool.path]?.();
    return card ? [{ path: tool.path, ...card }] : [];
  });
}

/** Prioritize the two tools for planning work and evaluating an office. */
const featured = [STANDUP_PATH, OFFICE_COSTS_PATH];

function ToolLink({ card, large }: { card: Awaited<ReturnType<typeof cards>>[number]; large: boolean }) {
  const image = illustrationFor(card.path);
  return (
    <Link
      href={card.path}
      className={cn(
        "group flex h-full gap-4 [overflow-wrap:anywhere]",
        large ? "flex-col gap-5 sm:gap-6" : "items-start border-t border-border py-6 sm:gap-5 sm:py-8",
      )}
    >
      {image && (
        <span className={cn("block shrink-0 overflow-hidden bg-muted", large ? "w-full rounded-3xl" : "w-20 rounded-xl sm:w-32 sm:rounded-2xl")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image}
            alt=""
            width={1600}
            height={900}
            loading={large ? "eager" : "lazy"}
            decoding="async"
            className={cn(
              "block w-full object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover:scale-[1.03]",
              large ? "aspect-video" : "aspect-square sm:aspect-[4/3]",
            )}
          />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className={cn(
          "flex items-start justify-between gap-3 text-balance",
          large
            ? "font-[family-name:var(--tf-serif)] text-[27px] leading-[1.08] tracking-[-0.035em] sm:text-[33px]"
            : "[font-family:var(--tf-serif)] text-[22px] leading-[1.15] tracking-[-0.03em] sm:text-[26px]",
          CJK_HEADLINE,
        )}>
          {card.name}
          <ArrowRight className="mt-[0.2em] size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1" />
        </h2>
        <p className={cn("mt-2 max-w-[54ch] text-pretty leading-[1.55] text-muted-foreground", large ? "text-[16px]" : "text-[14px] sm:text-[15px]")}>
          {card.description}
        </p>
      </div>
    </Link>
  );
}

/** The visible list and the collection graph use the same locale and ordering. */
export async function ToolsHub({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale as Locale);
  const copy = TOOLS_HUB[locale as Locale];
  const available = await cards(locale as Locale);
  const list = [
    ...available.filter(({ path }) => featured.includes(path)),
    ...available.filter(({ path }) => !featured.includes(path)),
  ];
  const listId = `${absoluteUrl(locale, TOOLS_PATH)}#tools`;

  return (
    <MarketingShell path={TOOLS_PATH}>
      <JsonLd schema={pageGraph({
        locale,
        path: TOOLS_PATH,
        type: "CollectionPage",
        name: copy.meta.title,
        description: copy.meta.description,
        mainEntity: listId,
        nodes: [{
          "@type": "ItemList",
          "@id": listId,
          itemListElement: list.map((card, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: card.name,
            url: absoluteUrl(locale, card.path),
          })),
        }],
      })} />
      <section className={cn(COLUMN, "tf-page-start pb-16 sm:pb-24")}>
        <div className="flex flex-col items-center text-center">
          <h1
            className={cn(
              "max-w-[23ch] text-balance font-[family-name:var(--tf-serif)] text-[clamp(2.75rem,6.1vw,5.5rem)] font-normal leading-[1.02] tracking-[-0.045em] [overflow-wrap:anywhere]",
              CJK_HEADLINE,
            )}
          >
            {emphasised(copy.title, locale, "")}
          </h1>
          <p className={cn(LEAD, "mt-5 max-w-[40rem] text-balance")}>{copy.body}</p>
        </div>
        <ul className="mt-8 grid gap-x-7 sm:mt-12 md:grid-cols-2 lg:gap-x-10">
          {list.map((card) => (
            <li key={card.path} className={cn("min-w-0", featured.includes(card.path) && "pb-10 sm:pb-14")}>
              <ToolLink card={card} large={featured.includes(card.path)} />
            </li>
          ))}
        </ul>
      </section>
      <Closing />
    </MarketingShell>
  );
}
