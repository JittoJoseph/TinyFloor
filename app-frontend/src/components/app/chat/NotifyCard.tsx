"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Bell } from "web-shared/components/ui/icons";
import { askToNotify, useNotifyPermission } from "@/lib/notify";

const KEY = "tf-notify-card";

function dismissedBefore() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Asking for desktop notifications where they make sense: in Chat, once
 * there's someone to hear from, and until you answer either way. The browser's
 * own question comes only from the button; Settings keeps the same switch.
 */
export function NotifyCard() {
  const t = useTranslations("chat");
  const permission = useNotifyPermission();
  const [dismissed, setDismissed] = useState(dismissedBefore);
  if (permission !== "default" || dismissed) return null;

  const done = () => {
    setDismissed(true);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // Private windows: asked again next time, no harm.
    }
  };
  // A quiet note over your name at the foot of the list: the bell, what it does, and the two answers
  // under the words, the way in first. Nothing in it moves or glows; it waits until you answer.
  return (
    <div className="squircle mx-2 mb-2 flex shrink-0 gap-2.5 rounded-[14px] bg-card p-3 shadow-[0_0_0_1px_var(--ui-border),0_1px_2px_rgb(0_0_0/0.04)]">
      <span className="squircle flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-muted text-muted-foreground">
        <Bell className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium leading-[18px] text-foreground">{t("notifyTitle")}</p>
        <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">{t("notifyBody")}</p>
        <div className="-ms-0.5 mt-2.5 flex items-center gap-1">
          <button
            type="button"
            onClick={async () => {
              await askToNotify();
              done();
            }}
            className="squircle h-7 cursor-pointer rounded-[9px] bg-foreground px-3 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90 active:opacity-80"
          >
            {t("notifyOn")}
          </button>
          <button
            type="button"
            onClick={done}
            className="squircle h-7 cursor-pointer rounded-[9px] px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t("notNow")}
          </button>
        </div>
      </div>
    </div>
  );
}
