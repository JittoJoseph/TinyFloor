"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, MessageSquare, Plus } from "web-shared/components/ui/icons";
import { Modal } from "@/components/ui/Modal";
import { Tooltip } from "@/components/motion/tooltip";
import { GoogleCalendarIcon } from "@/components/calendar/GoogleCalendarIcon";
import { help } from "@/lib/help";
import { RAIL_APPS, railApps, useRailApps, type RailApp } from "@/lib/railApps";
import { cn } from "web-shared/lib/utils";
import { track } from "web-shared/lib/analytics";

let shown = false;
const listeners = new Set<() => void>();
const setShown = (next: boolean) => {
  shown = next;
  listeners.forEach((listener) => listener());
};

/** The apps dialog, from the rail's plus on a wide screen or your menu on a phone. */
export const appsDialog = {
  open: (from: "rail" | "you_menu" = "rail") => {
    track("apps_opened", { from });
    setShown(true);
  },
  close: () => setShown(false),
};

const useAppsShown = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => shown,
    () => false,
  );

/** Rendered once in the office, for whichever way it was opened. */
export function AppsDialogHost() {
  const open = useAppsShown();
  return <AppsDialog open={open} onClose={appsDialog.close} />;
}

/**
 * The plus at the end of the rail's places: the apps a team can add beside
 * them, and a way to ask for one that isn't there yet.
 */
export function AddAppsButton() {
  const t = useTranslations("shell.apps");
  const open = useAppsShown();
  return (
    <>
      <Tooltip content={t("add")} side="right" wrapperClassName="w-full">
        <button
          type="button"
          aria-label={t("add")}
          aria-haspopup="dialog"
          onClick={() => appsDialog.open("rail")}
          className="group relative flex w-full cursor-pointer flex-col items-center outline-none"
        >
          <span
            className={cn(
              "flex size-10 items-center justify-center squircle rounded-[15px] transition-[background-color,color,transform] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-ring group-active:scale-95 [&_svg]:size-5",
              open ? "bg-foreground/[0.08] text-foreground" : "text-faint group-hover:bg-foreground/[0.06] group-hover:text-foreground",
            )}
          >
            <Plus />
          </span>
        </button>
      </Tooltip>
    </>
  );
}

const ICONS: Record<RailApp, ReactNode> = {
  calendar: <GoogleCalendarIcon size={24} />,
};

export function AppsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("shell.apps");
  const tc = useTranslations("common");
  const pinned = useRailApps();

  return (
    <Modal open={open} onClose={onClose} label={t("title")} closeLabel={tc("close")} className="squircle sm:max-w-[30rem]">
      <div className="px-6 pb-3 pt-6 pe-14">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{t("title")}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{t("note")}</p>
      </div>
      <ul className="px-3 pb-2">
        {RAIL_APPS.map((app) => {
          const on = pinned.includes(app);
          return (
            <li key={app}>
              <AppRow icon={ICONS[app]} title={t(`${app}.title`)} description={t(`${app}.note`)}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (on) railApps.remove(app, pinned);
                    else railApps.add(app, pinned);
                    track(on ? "app_removed" : "app_added", { app });
                  }}
                  className={cn(
                    "group/add flex h-8 min-w-[5.5rem] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
                    on ? "border border-border-strong text-foreground hover:bg-muted" : "bg-foreground text-background hover:bg-foreground/85",
                  )}
                >
                  {on ? (
                    <>
                      <Check className="size-3.5 group-hover/add:hidden" />
                      <span className="group-hover/add:hidden">{t("added")}</span>
                      <span className="hidden group-hover/add:inline">{t("remove")}</span>
                    </>
                  ) : (
                    t("addOne")
                  )}
                </button>
              </AppRow>
            </li>
          );
        })}
      </ul>
      {/* What a team works in, asked of the people who make it: a conversation, not a form. */}
      <div className="mx-6 mb-6 border-t border-border pt-4">
        <AppRow
          flat
          icon={<MessageSquare className="size-5 text-muted-foreground" />}
          title={t("missing")}
          description={t("missingNote")}
        >
          <button
            type="button"
            onClick={() => {
              track("app_requested");
              onClose();
              help.open("apps");
            }}
            className="flex h-8 shrink-0 cursor-pointer items-center rounded-full border border-border-strong px-3.5 text-[12.5px] font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {t("request")}
          </button>
        </AppRow>
      </div>
    </Modal>
  );
}

function AppRow({ icon, title, description, flat, children }: { icon: ReactNode; title: string; description: string; flat?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-3.5", flat ? "" : "rounded-[14px] px-3 py-3")}>
      <span className="squircle flex size-11 shrink-0 items-center justify-center rounded-[13px] border border-border bg-background">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}
