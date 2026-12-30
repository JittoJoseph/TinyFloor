"use client";

import { plainMessage } from "shared-protocol/chatFormat";
import { useEffect, useEffectEvent } from "react";
import { useTranslations } from "next-intl";
import { isDm } from "shared-protocol/chat";
import { useRouter } from "@/lib/i18n/navigation";
import { chat } from "@/lib/ChatSocket";
import { useCall } from "@/lib/useCall";
import { notify, setBadge, useNotifyPermission } from "@/lib/notify";
import { onOpenFromPush, startPush, stopPush } from "@/lib/push";
import { usePrefs } from "@/lib/prefs";
import { POKED_YOU_EVENT, WAVED_AT_YOU_EVENT } from "@/lib/floor";
import { help } from "@/lib/help";
import { onSeatWait } from "@/lib/seatWait";
import { playSound } from "@/lib/sounds";

/** Messages meant for you, while you're in another window: a direct message, a mention. */
export function MessageAlerts({ chatPath }: { chatPath: (channel: string) => string }) {
  const router = useRouter();
  // The path changes with every render of the shell; the subscription should not.
  const open = useEffectEvent((channel: string) => router.push(chatPath(channel)));

  useEffect(
    () =>
      chat.onIncoming((message) => {
        const dm = isDm(message.channel);
        if (!dm && !message.mentions?.includes(chat.getSnapshot().me)) return;
        const body = plainMessage(message.body) || message.files?.map((file) => `📎 ${file.name}`).join(", ") || "";
        notify({
          title: dm ? message.authorName : `${message.authorName} · #${message.channel}`,
          body: body.length > 160 ? `${body.slice(0, 160)}…` : body,
          tag: `chat:${message.channel}`,
          onClick: () => open(message.channel),
        });
      }),
    [],
  );
  return null;
}

/**
 * What reaches you in another window (lib/notify.ts): a direct message, a
 * mention, the TinyFloor team writing, a call or an ask into a meeting, a
 * wave, and, for an admin, someone waiting for a seat. Clicking one brings
 * the office back, at the conversation (or People) it came from. On a device without TinyFloor open, messages still come, as pushes. Nothing else: someone walking
 * in, or a busy channel, is for when you're looking. The installed app's icon
 * counts what's waiting, as the tab's title does.
 */
export function DesktopAlerts({
  chatPath,
  waiting,
  seatWaits,
}: {
  chatPath: (channel: string) => string;
  waiting: number;
  /** For an admin: where People is, so someone waiting for a seat is heard about and opens it. Null for everyone else. */
  seatWaits?: { people: string; office: string } | null;
}) {
  const tShell = useTranslations("shell");
  const tCall = useTranslations("call");
  const tMeetings = useTranslations("meetings");
  const router = useRouter();
  const { incoming, invite } = useCall("incoming", "invite");

  // Someone waiting for a seat is a person kept outside: a sound, and a notification that stays until it's seen.
  const letIn = useEffectEvent((path: string) => router.push(path));
  const people = seatWaits?.people;
  const officeName = seatWaits?.office;
  useEffect(() => {
    if (!people) return;
    return onSeatWait(({ joined }) => {
      if (!joined) return;
      playSound("join");
      notify({
        title: tShell("waitingForSeat", { name: joined.name }),
        body: tShell("waitingForSeatBody", { office: officeName ?? "" }),
        tag: `seat-wait:${joined.id}`,
        sticky: true,
        onClick: () => letIn(people),
      });
    });
  }, [people, officeName, tShell]);

  useEffect(() => help.onNews((news) => notify({ title: news.title, body: news.body, tag: "help", onClick: () => help.open("notification") })), []);

  // A call rings until it's answered or over, and so does its notification.
  useEffect(() => {
    if (!incoming) return;
    return notify({ title: incoming.name, body: tCall("incoming"), tag: `call:${incoming.id}`, sticky: true });
  }, [incoming, tCall]);

  useEffect(() => {
    if (!invite) return;
    return notify({
      title: invite.fromName,
      body: invite.name ? tMeetings("invitedTo", { name: invite.name }) : tMeetings("invited"),
      tag: `meeting:${invite.meeting}`,
      sticky: true,
    });
  }, [invite, tMeetings]);

  useEffect(() => {
    const waved = (event: Event) => {
      const { id, name } = (event as CustomEvent<{ id: string; name: string }>).detail;
      notify({ title: tShell("waved", { name }), tag: `wave:${id}` });
    };
    const poked = (event: Event) => {
      const { id, name } = (event as CustomEvent<{ id: string; name: string }>).detail;
      notify({ title: tShell("poked", { name }), tag: `poke:${id}` });
    };
    window.addEventListener(WAVED_AT_YOU_EVENT, waved);
    window.addEventListener(POKED_YOU_EVENT, poked);
    return () => {
      window.removeEventListener(WAVED_AT_YOU_EVENT, waved);
      window.removeEventListener(POKED_YOU_EVENT, poked);
    };
  }, [tShell]);

  // While closed, the chat pushes instead (lib/push.ts): this browser is
  // subscribed while notifications are allowed and on, and not otherwise.
  const permission = useNotifyPermission();
  const { desktopNotifications } = usePrefs();
  useEffect(() => {
    if (permission !== "granted") return;
    void (desktopNotifications ? startPush() : stopPush());
  }, [permission, desktopNotifications]);
  const go = useEffectEvent((path: string) => router.push(path));
  useEffect(() => onOpenFromPush(go), []);

  useEffect(() => {
    setBadge(waiting);
  }, [waiting]);
  useEffect(() => () => setBadge(0), []);

  return <MessageAlerts chatPath={chatPath} />;
}
