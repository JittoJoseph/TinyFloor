"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Building2, ChevronDown, CreditCard, HelpCircle, LogOut, MonitorDown, Plus, Settings2, UserPlus, UserRound } from "web-shared/components/ui/icons";
import { useRouter } from "@/lib/i18n/navigation";
import { api, type Office, type OfficeSummary } from "web-shared/lib/api";
import { officePath, openSettings, useSitePage } from "@/lib/links";
import { Logo } from "web-shared/components/app/Logo";
import { useAuth } from "@/contexts/AuthContext";
import { help } from "@/lib/help";
import { openOfficeAhead } from "@/lib/officeAhead";
import { OfficeMark } from "./OfficeMark";
import { useShellFrame } from "./AppShell";
import { Menu, MenuItem, MenuLabel, MenuSeparator, useCloseMenu } from "@/components/ui/Menu";
import { install, useCanInstall } from "@/lib/install";
import { cn } from "web-shared/lib/utils";
import { useInvite } from "./Invite";
import { PLAN_NAMES } from "@/components/billing/PlanCards";
import { track } from "web-shared/lib/analytics";

const DAY = 24 * 60 * 60 * 1000;

/** Your other offices, fetched once something reaches for them, not every time an office opens. */
export function useOtherOffices(officeId: string) {
  const [offices, setOffices] = useState<OfficeSummary[]>([]);
  const asked = useRef(false);
  const load = () => {
    if (asked.current) return;
    asked.current = true;
    api.me().then(
      ({ offices: mine }) => setOffices(mine),
      () => (asked.current = false),
    );
  };
  return { others: offices.filter((one) => one.id !== officeId), load };
}

/**
 * TinyFloor's mark at the top of the rail, and the office's menu under it:
 * which office this is, bringing people in (the one thing most worth doing
 * here, so it leads), settings and help, what an admin looks after, your
 * other offices, and signing out. Nothing here leads out to the demo.
 */
export function OfficeSwitcher({ office }: { office: Office }) {
  const t = useTranslations("shell");
  const { others, load } = useOtherOffices(office.id);
  const frame = useShellFrame();

  return (
    <Menu
      align="start"
      within={frame}
      width={256}
      dense
      onOpenChange={(shown) => shown && track("menu_opened", { menu: "office" })}
      trigger={
        <button
          type="button"
          aria-label={`${office.name} · ${t("switchOffice")}`}
          title={office.name}
          onPointerEnter={load}
          onFocus={load}
          onPointerDown={load}
          className="group relative block cursor-pointer rounded-[13px] outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Logo size={40} />
          {/* A menu opens here: the small chevron on the mark's corner says so. */}
          <span
            aria-hidden
            className="absolute -bottom-1 -end-1 flex size-[17px] items-center justify-center rounded-full bg-card text-muted-foreground shadow-[0_1px_2px_rgb(0_0_0/0.12),0_0_0_1px_var(--ui-border)] transition-colors group-hover:text-foreground group-aria-expanded:rotate-180"
          >
            <ChevronDown className="size-3" strokeWidth={2.4} />
          </span>
        </button>
      }
    >
      <OfficeMenu office={office} others={others} header />
    </Menu>
  );
}

/**
 * What the office menu holds, wherever it opens: the rail's menu, or a phone's
 * own menu, where the office is a row and this opens beneath it. Bringing
 * people in leads; then settings and help, what an admin looks after, your
 * other offices, and signing out. Every row's mark sits on one centre line.
 */
export function OfficeMenu({ office, others, header = false }: { office: Office; others: OfficeSummary[]; header?: boolean }) {
  const t = useTranslations("shell");
  const tSettings = useTranslations("settings");
  const tOffice = useTranslations("office.settings");
  const tHelp = useTranslations("help");
  const router = useRouter();
  const invite = useInvite();
  const close = useCloseMenu();
  const canInstall = useCanInstall();
  const { signOut, isGuest } = useAuth();
  const home = useSitePage();
  const admin = office.role === "admin";

  return (
    <>
      {header && <OfficeHead office={office} />}
      {invite && (
        <button
          type="button"
          onClick={() => {
            close();
            invite("office_menu");
          }}
          className="mb-1 mt-0.5 flex h-8 w-full cursor-pointer items-center justify-center gap-2 rounded-[6px] bg-foreground text-[13px] font-medium text-background outline-none transition-[background-color,transform] hover:bg-foreground/90 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.99] [&_svg]:size-4"
        >
          <UserPlus />
          {t("invitePeople")}
        </button>
      )}
      {header && (
        <>
          <MenuSeparator />
          <MenuItem icon={<Settings2 />} onSelect={() => openSettings(undefined, "office_menu")}>
            {t("settings")}
          </MenuItem>
        </>
      )}
      {admin && (
        <MenuItem icon={<CreditCard />} onSelect={() => openSettings("plan", "office_menu")}>
          {tSettings("sections.plan")}
        </MenuItem>
      )}
      {!header && admin && (
        <MenuItem icon={<Building2 />} onSelect={() => openSettings("office", "office_menu")}>
          {tOffice("title")}
        </MenuItem>
      )}
      {/* A phone's menu has Help of its own, under the office. */}
      {header && (
        <MenuItem icon={<HelpCircle />} onSelect={() => help.open("office_menu")}>
          {tHelp("title")}
        </MenuItem>
      )}
      {header && canInstall && (
        <MenuItem icon={<MonitorDown />} onSelect={() => void install()}>
          {t("installApp")}
        </MenuItem>
      )}

      {/* Opened beneath a row, the inset already sets it apart; a line there reads as a gap. */}
      {header && <MenuSeparator />}
      {others.length > 0 && <MenuLabel>{t("switchTo")}</MenuLabel>}
      {others.map((one) => (
        <MenuItem
          key={one.id}
          icon={<OfficeMark name={one.name} size={20} />}
          onSelect={() => {
            track("office_switched");
            openOfficeAhead(one.id);
            router.push(officePath(one.id));
          }}
          hint={
            one.here ? (
              <span className="flex items-center gap-1.5 tabular-nums">
                <span className="size-1.5 rounded-full bg-ok" />
                {one.here}
              </span>
            ) : undefined
          }
        >
          {one.name}
        </MenuItem>
      ))}
      <MenuItem
        icon={<Plus />}
        onSelect={() => {
          track("menu_item_picked", { item: "new_office" });
          router.push("/create");
        }}
      >
        {t("newOffice")}
      </MenuItem>
      {header && (
        <>
          <MenuSeparator />
          {isGuest && (
            <MenuItem
              icon={<UserRound />}
              onSelect={() => {
                track("menu_item_picked", { item: "make_account" });
                router.push("/auth?mode=signup");
              }}
            >
              {t("makeAccount")}
            </MenuItem>
          )}
          <MenuItem
            icon={<LogOut className="rtl:rotate-180" />}
            onSelect={async () => {
              track("signed_out", { from: "menu" });
              await signOut();
              window.location.assign(home);
            }}
          >
            {t("signOut")}
          </MenuItem>
        </>
      )}
    </>
  );
}

/**
 * The office, at the head of its menu: its letter, its name, and its plan with
 * what matters about it now (the trial's days, billing to add, or who's in it).
 */
function OfficeHead({ office }: { office: Office }) {
  const t = useTranslations("shell");
  const tp = useTranslations("billing.page");
  // Days are counted from when the menu first rendered; a trial ends at its own pace, not by the render.
  const [now] = useState(() => Date.now());
  const trialDays = office.trialEndsAt ? Math.max(0, Math.ceil((office.trialEndsAt - now) / DAY)) : null;
  const unpaid = office.plan === "free" && !!office.trialEndedAt;
  const plan = office.plan !== "free" || unpaid ? PLAN_NAMES.pro : PLAN_NAMES.free;
  const members = office.plan === "free" ? t("membersOf", { used: office.members, seats: office.seats }) : t("members", { count: office.members });
  const state = trialDays !== null ? tp("daysLeft", { count: trialDays }) : unpaid ? tp("pillBilling") : members;
  return (
    <div className="flex items-center gap-2.5 px-1.5 pb-2 pt-1.5">
      <OfficeMark name={office.name} size={32} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-semibold leading-tight text-foreground">{office.name}</p>
        <p className="mt-0.5 truncate text-[12px] leading-tight text-muted-foreground">
          {plan} · <span className={cn((trialDays !== null || unpaid) && (unpaid ? "text-warn" : "text-foreground"))}>{state}</span>
        </p>
      </div>
    </div>
  );
}
