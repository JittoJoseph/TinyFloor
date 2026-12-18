"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Chats } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { IconButton } from "@/components/ui/IconButton";
import { cornerKey } from "@/components/radar/PopOutKey";
import { useAuth } from "@/contexts/AuthContext";
import { usePlace } from "@/components/app/place";
import { useFloor } from "@/lib/floor";
import { closeFloorChat, openFloorChat, useFloorChat } from "@/lib/floorChat";
import { useChat } from "@/lib/useChat";

/**
 * The chat window from the floor's corner, beside the pop-out: it opens on
 * whoever wrote to you last and is waiting on an answer, otherwise whoever you
 * last wrote with, otherwise someone here now; the window's own picker turns it
 * to anyone else. Pressed again, it closes.
 */
export function ChatKey() {
  const t = useTranslations("chat");
  const place = usePlace();
  const state = useChat();
  const { user } = useAuth();
  const floor = useFloor();
  const open = useFloorChat();
  const me = user?.id ?? state.me;

  const { who, unread } = useMemo(() => {
    const team = new Set(place.people.map((one) => one.id));
    const dms = state.channels
      .filter((one) => one.kind === "dm" && one.withId && one.withId !== me && team.has(one.withId))
      .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
    const unread = dms.reduce((sum, one) => sum + (one.unread ?? 0), 0);
    const waiting = dms.find((one) => (one.unread ?? 0) > 0);
    const here = floor.find((one) => one.id !== me && team.has(one.id));
    return { who: waiting?.withId ?? dms[0]?.withId ?? here?.id ?? null, unread };
  }, [state.channels, place.people, floor, me]);

  if (!me || (!who && !open)) return null;
  const name = place.people.find((one) => one.id === who)?.displayName ?? "";
  return (
    <IconButton
      label={open ? t("closeWindow") : t("sayTo", { name })}
      side="top"
      aria-pressed={!!open}
      onClick={() => {
        if (open) return closeFloorChat();
        if (!who) return;
        track("floor_chat_key", { unread: unread > 0 });
        openFloorChat(who);
      }}
      icon={<Chats />}
      mark={
        !open && unread > 0 ? (
          <span className="absolute -end-1 -top-1 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] font-semibold leading-4 text-brand-foreground tabular-nums ring-2 ring-[var(--ui-card)]">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : undefined
      }
      className={cornerKey(!!open)}
    />
  );
}
