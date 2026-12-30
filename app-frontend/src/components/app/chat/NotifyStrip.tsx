"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion } from "motion/react";
import { Bell, X } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { EASE_OUT } from "@/lib/ease";
import { askToNotify, useNotifyPermission } from "@/lib/notify";

/** When you last closed it. */
const KEY = "tf-notify-closed";
/** Closed, it stays away this long. */
const AWAY_MS = 7 * 24 * 60 * 60 * 1000;
/** Into a chat, this long before it asks: the conversation lands first. */
const AFTER_MS = 900;
/** It has slid out once since the page loaded: from then on it's simply there. */
let out = false;

function closedLately() {
  try {
    return Date.now() - Number(localStorage.getItem(KEY) ?? 0) < AWAY_MS;
  } catch {
    return false;
  }
}

/**
 * Asking for notifications in every chat, for as long as the browser hasn't
 * been asked. It slides out from behind the box; closed, it's gone for a week.
 * The browser's own question comes only from the button; Settings keeps the
 * same switch.
 */
export function NotifyStrip({ words, compact = false }: { words: string; compact?: boolean }) {
  const t = useTranslations("chat");
  const permission = useNotifyPermission();
  const [dismissed, setDismissed] = useState(closedLately);
  const [due, setDue] = useState(out);
  useEffect(() => {
    const timer = setTimeout(() => {
      out = true;
      setDue(true);
    }, AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // How much of it lies behind the box: enough for the box's round corners.
  const behind = compact ? 20 : 24;

  const done = () => {
    setDismissed(true);
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {
      // Private windows: asked again next time, no harm.
    }
  };

  return (
    <AnimatePresence initial={false}>
      {due && permission === "default" && !dismissed && (
        <motion.div
          key="notify"
          initial={{ height: 0, marginBottom: 0, opacity: 0 }}
          animate={{ height: "auto", marginBottom: -behind, opacity: 1 }}
          exit={{ height: 0, marginBottom: 0, opacity: 0, transition: { duration: 0.24, ease: EASE_OUT, opacity: { duration: 0.12 } } }}
          transition={{ duration: 0.36, ease: EASE_OUT, opacity: { duration: 0.2 } }}
          className="overflow-hidden"
        >
          {/* Its foot runs on behind the box, so the two read as one piece. */}
          <div
            className={cn(
              "squircle flex items-center gap-2.5 border border-b-0 border-border bg-muted pt-1.5 text-[13px]",
              compact ? "rounded-t-[18px] pe-1.5 ps-3.5" : "rounded-t-[22px] pe-2 ps-4",
            )}
            style={{ paddingBottom: behind + 6 }}
          >
            <Bell className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 leading-[18px] text-balance text-muted-foreground">{words}</span>
            <button
              type="button"
              onClick={async () => {
                await askToNotify("chat");
                done();
              }}
              className="squircle h-7 shrink-0 cursor-pointer rounded-[10px] bg-foreground/[0.09] px-3 font-medium text-foreground transition-colors hover:bg-foreground/[0.14]"
            >
              {t("notifyAllow")}
            </button>
            <button
              type="button"
              aria-label={t("notNow")}
              title={t("notNow")}
              onClick={done}
              className="squircle flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
