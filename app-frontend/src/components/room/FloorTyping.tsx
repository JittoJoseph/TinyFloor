"use client";

import { useEffect, useEffectEvent } from "react";
import { useTranslations } from "next-intl";
import { dmMembers } from "shared-protocol/chat";
import { useRouter } from "@/lib/i18n/navigation";
import { chat } from "@/lib/ChatSocket";
import { openFloorChat } from "@/lib/floorChat";
import { OPEN_TYPING_EVENT, setTypingLabel } from "@/lib/floorTyping";

/**
 * What a typing bubble on the floor opens: a direct message in its window over
 * the floor, a channel in Chat. Renders nothing.
 */
export function FloorTyping({ chatPath }: { chatPath: (channel: string) => string }) {
  const t = useTranslations("chat");
  const router = useRouter();

  useEffect(() => setTypingLabel((name) => t("typingOne", { name })), [t]);

  const open = useEffectEvent((channel: string) => {
    const other = dmMembers(channel)?.find((id) => id !== chat.getSnapshot().me);
    if (other) openFloorChat(other);
    else router.push(chatPath(channel));
  });

  useEffect(() => {
    const onOpen = (event: Event) => open((event as CustomEvent<{ channel: string }>).detail.channel);
    window.addEventListener(OPEN_TYPING_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TYPING_EVENT, onOpen);
  }, []);

  return null;
}
