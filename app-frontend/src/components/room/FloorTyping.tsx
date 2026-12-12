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
 * the floor, a channel in Chat. In the demo office you see others writing to
 * each other too: that bubble opens your own conversation with the writer.
 * Renders nothing.
 */
export function FloorTyping({ chatPath }: { chatPath: (channel: string) => string }) {
  const t = useTranslations("chat");
  const router = useRouter();

  useEffect(() => setTypingLabel((name) => t("typingOne", { name })), [t]);

  const open = useEffectEvent((channel: string, writer: string) => {
    const pair = dmMembers(channel);
    const me = chat.getSnapshot().me;
    if (!pair) router.push(chatPath(channel));
    else if (me && pair.includes(me)) openFloorChat(pair.find((id) => id !== me) ?? writer);
    else if (writer !== me) openFloorChat(writer);
  });

  useEffect(() => {
    const onOpen = (event: Event) => {
      const { channel, writer } = (event as CustomEvent<{ channel: string; writer: string }>).detail;
      open(channel, writer);
    };
    window.addEventListener(OPEN_TYPING_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_TYPING_EVENT, onOpen);
  }, []);

  return null;
}
