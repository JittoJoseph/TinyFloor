import { useTranslations } from "next-intl";
import { SiteLink as Link } from "@/lib/i18n/SiteLink";
import type { Locale } from "web-shared/lib/i18n/routing";
import { ArrowRight } from "web-shared/components/ui/icons";
import { TOOLS_PATH, toolsIn } from "@/lib/tools/catalog";
import { FEW_TOOL_NAMES, TOOLS_HUB } from "@/lib/tools/hub-copy";

/** The footer's names for the tools written in every language. */
const EVERYWHERE: Record<string, "icebreakers" | "officeCosts" | "timeZones"> = {
  "/tools/icebreaker-questions": "icebreakers",
  "/tools/virtual-office-cost-calculator": "officeCosts",
  "/tools/time-zone-meeting-planner": "timeZones",
};

/**
 * At the end of a free tool's page: the other tools written in its language,
 * under a heading that leads to the index of all of them.
 */
export function RelatedTools({ locale, path }: { locale: string; path: string }) {
  const t = useTranslations("home.footer");
  const few = FEW_TOOL_NAMES[locale as Locale] ?? {};
  const others = toolsIn(locale)
    .filter((tool) => tool.path !== path)
    .map((tool) => ({ path: tool.path, name: EVERYWHERE[tool.path] ? t(EVERYWHERE[tool.path]) : few[tool.path] }))
    .filter((tool) => tool.name);
  if (!others.length) return null;

  return (
    <nav aria-label={t("tools")} className="mt-12">
      <h2>
        <Link href={TOOLS_PATH} className="inline-flex items-center gap-2 font-[family-name:var(--tf-serif)] text-[30px] font-normal leading-[1.1] tracking-[-0.03em] sm:text-[36px]">
          {TOOLS_HUB[locale as Locale]?.label ?? t("tools")}
          <ArrowRight className="size-5 rtl:rotate-180" />
        </Link>
      </h2>
      <ul className="mt-5 grid gap-x-8 sm:grid-cols-2">
        {others.map((tool) => (
          <li key={tool.path}>
            <Link href={tool.path} className="group flex h-full items-center justify-between gap-3 border-b border-border py-4 text-[15px] underline-offset-4 hover:underline">
              {tool.name}
              <ArrowRight className="size-4 shrink-0 text-muted-foreground rtl:rotate-180 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:rtl:group-hover:-translate-x-0.5" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
