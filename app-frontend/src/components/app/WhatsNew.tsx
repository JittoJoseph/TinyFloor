"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, Gift, X } from "web-shared/components/ui/icons";
import { siteHref } from "web-shared/lib/site";
import { track } from "web-shared/lib/analytics";
import { cn } from "web-shared/lib/utils";
import { useAuthIfAny } from "@/contexts/AuthContext";
import { Tooltip } from "@/components/motion/tooltip";
import { Button } from "@/components/motion/button/base";
import { useRouter, usePathname } from "@/lib/i18n/navigation";
import { officeEditPath } from "@/lib/links";
import { FLOOR_ARRIVED_EVENT, myStatus } from "@/lib/floor";
import { help, useHelp } from "@/lib/help";
import { useWide } from "@/lib/hooks/use-wide";
import { dayOf, itemsFor, whatsNew, useWhatsNew, type WhatsNewId, type WhatsNewItem } from "@/lib/whatsNew";
import { usePlaceIfAny } from "./place";

/** How long after the floor shows before a change comes up by itself: you've looked around first. */
const SETTLE_MS = 2500;
/** How often it looks again while something else has you. */
const RETRY_MS = 3000;

/** You, in an office: who you are, what's for you there, and when you joined it. Nothing in the lobby. */
function useReader() {
  const auth = useAuthIfAny();
  const place = usePlaceIfAny();
  const user = auth?.user && !auth.user.guest ? auth.user.id : null;
  const office = place?.kind === "office" ? place.id : null;
  const admin = place?.role === "admin";
  const joinedAt = (user && place?.people.find((one) => one.id === user)?.joinedAt) || 0;
  // Plain values only: the office's shell renders often, and a pending arrival mustn't start over each time.
  return useMemo(() => (user && office ? { user, office, items: itemsFor(admin), joinedAt } : null), [user, office, admin, joinedAt]);
}

/** What's new, at the rail's foot above Settings: a dot while there's something you haven't seen. */
export function WhatsNewRailButton({ Icon }: { Icon: (props: { icon: ReactNode; active: boolean }) => ReactNode }) {
  const t = useTranslations("whatsNew");
  const reader = useReader();
  const { shown } = useWhatsNew();
  // Read where it's kept, each render: opening it changes the state above, so the dot goes as soon as you look.
  const dot = !!reader && whatsNew.unseen(reader.user, reader.items, reader.joinedAt);
  if (!reader) return null;
  const open = !!shown;
  return (
    <Tooltip content={t("title")} side="right" wrapperClassName="w-full">
      <button
        type="button"
        aria-label={t("title")}
        aria-expanded={open}
        data-whats-new-button
        onClick={() => whatsNew.toggle(reader.user)}
        className="group relative flex w-full cursor-pointer flex-col items-center outline-none"
      >
        <span
          className={cn(
            "relative flex size-10 items-center justify-center squircle rounded-[15px] transition-[background-color,color,transform] duration-150 group-focus-visible:ring-2 group-focus-visible:ring-ring group-active:scale-95",
            open ? "bg-foreground/[0.08] text-foreground" : "text-muted-foreground group-hover:bg-foreground/[0.06] group-hover:text-foreground",
          )}
        >
          <Icon icon={<Gift />} active={open} />
          {dot && !open && <span className="absolute end-1.5 top-1.5 size-2 rounded-full bg-brand ring-2 ring-rail" />}
        </span>
      </button>
    </Tooltip>
  );
}

/**
 * The panel: beside the rail at its foot, where Help opens, so one closes the
 * other. One change at a time, large, with its picture, a way straight to it
 * and its changelog page; the others are a short list under it, and picking
 * one brings it up. Opened by itself, it's that one change and nothing else.
 */
export function WhatsNewPanel() {
  const t = useTranslations("whatsNew");
  const tc = useTranslations("common");
  const router = useRouter();
  const reader = useReader();
  const { shown } = useWhatsNew();
  const help = useHelp().shown;
  const wide = useWide();
  const reduce = useReducedMotion() ?? false;
  const panel = useRef<HTMLElement>(null);

  // Help opens in the same corner: it takes it.
  useEffect(() => {
    if (help) whatsNew.close();
  }, [help]);

  const open = !!shown && !!reader;

  // It belongs to the office it opened in: leaving it, or moving to another, puts it away.
  const office = reader?.office;
  useEffect(() => () => whatsNew.close(), [office]);

  // Opened from the rail, focus goes into it; opened by itself, it's left where it was.
  const fromRail = shown?.from === "rail";
  useEffect(() => {
    if (fromRail) panel.current?.focus();
  }, [fromRail]);

  // Put away from the keyboard or its close button: focus back to the rail button that opens it.
  const dismiss = () => {
    const inside = !!panel.current?.contains(document.activeElement);
    whatsNew.close();
    if (inside) document.querySelector<HTMLElement>("[data-whats-new-button]")?.focus();
  };

  // Pressing anywhere else puts it away; the rail button toggles it itself.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (panel.current?.contains(target) || target?.closest("[data-whats-new-button]")) return;
      whatsNew.close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const act = (item: WhatsNewItem) => {
    track("whats_new_action", { item: item.id });
    whatsNew.close();
    if (item.action === "arrange" && reader) router.push(officeEditPath(reader.office));
  };

  return (
    <AnimatePresence>
      {open && reader.items.length > 0 && (
        <motion.section
          ref={panel}
          key="whats-new"
          role="dialog"
          aria-label={t("title")}
          tabIndex={-1}
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
          animate={{
            opacity: 1,
            scale: 1,
            y: 0,
            transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
          }}
          exit={{
            opacity: 0,
            scale: reduce ? 1 : 0.98,
            y: reduce ? 0 : 6,
            transition: { duration: 0.12 },
          }}
          style={{ transformOrigin: "bottom left" }}
          className={cn(
            "fixed z-[95] flex flex-col overflow-hidden rounded-[10px] outline-none border border-border bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.06),0_16px_40px_-16px_rgb(0_0_0/0.28)] [--face-ring:var(--ui-card)]",
            wide
              ? "bottom-4 start-20 max-h-[calc(var(--app-height)-32px)] w-[344px]"
              : "inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+72px)] max-h-[calc(var(--app-height)-96px)]",
          )}
        >
          <header className="flex h-12 shrink-0 items-center ps-4 pe-2">
            <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{t("title")}</h2>
            <button
              type="button"
              aria-label={tc("close")}
              onClick={dismiss}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-[18px]"
            >
              <X />
            </button>
          </header>

          <Contents items={reader.items} only={shown?.from === "auto" ? shown.id : null} onAct={act} />
        </motion.section>
      )}
    </AnimatePresence>
  );
}

/**
 * What's in the panel, made afresh each time it opens, so it starts at the
 * newest: one change large, and the rest as a list to bring one up. `only`:
 * opened by itself for that one, which is all it shows.
 */
function Contents({ items, only, onAct }: { items: WhatsNewItem[]; only: WhatsNewId | null; onAct: (item: WhatsNewItem) => void }) {
  const t = useTranslations("whatsNew");
  const locale = useLocale();
  const [picked, setPicked] = useState<WhatsNewId | null>(null);
  // Picked from the list: its row goes, so focus moves to its title as it comes up.
  const focusTitle = useRef(false);
  const pick = (id: WhatsNewId) => {
    focusTitle.current = true;
    setPicked(id);
  };
  const featured = items.find((item) => item.id === (picked ?? only)) ?? items[0];
  const others = only ? [] : items.filter((item) => item !== featured);
  const date = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const short = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={featured.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.16 } }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          className="px-4 pb-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/whats-new/${featured.image}.webp`}
            alt=""
            width={720}
            height={450}
            decoding="async"
            className="aspect-[16/10] w-full rounded-[8px] bg-muted object-cover"
          />
          <p className="mt-3.5 text-[12px] text-muted-foreground tabular-nums">{date.format(dayOf(featured))}</p>
          <h3
            tabIndex={-1}
            ref={(title) => {
              if (!title || !focusTitle.current) return;
              focusTitle.current = false;
              title.focus();
            }}
            className="mt-0.5 text-[15px] font-semibold leading-snug outline-none"
          >{t(`items.${featured.id}.title`)}</h3>
          <p className="mt-1 text-[13.5px] leading-relaxed text-muted-foreground">{t(`items.${featured.id}.body`)}</p>
          <div className="mt-4 flex items-center gap-1">
            {featured.action && (
              <Button size="sm" className="h-8 px-3.5 text-[13px]" onClick={() => onAct(featured)}>
                {t(`actions.${featured.action}`)}
              </Button>
            )}
            {featured.changelog && (
              <a
                href={siteHref(locale, `/changelog/${featured.changelog}`)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => track("whats_new_read", { item: featured.id })}
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-[6px] text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5",
                  featured.action ? "px-2.5 text-muted-foreground hover:text-foreground" : "-ms-0.5 px-0.5 text-foreground hover:text-foreground/80",
                )}
              >
                {t("readMore")}
                <ArrowUpRight />
              </a>
            )}
          </div>
        </motion.div>
      </AnimatePresence>

      {others.length > 0 && (
        <div className="border-t border-border p-2">
          {others.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => pick(item.id)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-[8px] px-2 py-1.5 text-start outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/whats-new/${item.image}.webp`} alt="" width={56} height={35} className="h-[35px] w-14 shrink-0 rounded-[5px] bg-muted object-cover" />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t(`items.${item.id}.title`)}</span>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">{short.format(dayOf(item))}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A change worth everyone's attention comes up by itself, once: a moment
 * after the floor shows, while you're on it, not in a call, and with nothing
 * else open over it. Only on a wide screen, where the rail button it sits by
 * is there to find it again.
 */
export function WhatsNewOnArrival() {
  const reader = useReader();
  const place = usePlaceIfAny();
  const path = usePathname();
  const wide = useWide();
  const onFloor = !!place && path === place.paths.floor;

  const [arrived, setArrived] = useState(false);

  useEffect(() => {
    const arrive = () => setArrived(true);
    window.addEventListener(FLOOR_ARRIVED_EVENT, arrive);
    return () => window.removeEventListener(FLOOR_ARRIVED_EVENT, arrive);
  }, []);

  useEffect(() => {
    if (!arrived || !reader || !wide || !onFloor) return;
    let timer = 0;
    const attempt = () => {
      const item = whatsNew.due(reader.user, reader.items, reader.joinedAt);
      if (!item) return;
      // Something else has you (a call, a dialog, Help, the panel itself): it waits, and looks again in a moment.
      const busy =
        myStatus() === "in_call" ||
        !!document.querySelector("[role=dialog][aria-modal=true]") ||
        help.getSnapshot().shown ||
        !!whatsNew.getSnapshot().shown;
      if (busy) timer = window.setTimeout(attempt, RETRY_MS);
      else whatsNew.announce(reader.user, item.id);
    };
    timer = window.setTimeout(attempt, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [arrived, reader, wide, onFloor]);

  return null;
}
