"use client";

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUp, Check, Whiteboard, X } from "web-shared/components/ui/icons";
import type { MeetingChatMessage, MeetingInfo } from "shared-protocol/messages";
import { cn } from "web-shared/lib/utils";
import { Avatar, AvatarStack } from "@/components/character/Avatar";
import { boards } from "@/lib/boards";
import { IconButton } from "@/components/ui/IconButton";
import { meetingChat, useMeetingChat } from "@/lib/meetingChat";

/** Messages from one person this close together read as one group, under one name. */
const GROUP_MS = 3 * 60 * 1000;

/** Links in what was said, as links; nothing else is formatted. */
function Linked({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 ? (
          <a key={index} href={part} target="_blank" rel="noopener noreferrer" className="break-all underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground">
            {part}
          </a>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * The meeting's own chat, beside the stage: what's said here is for the
 * people in it, kept while it lasts (someone joining late reads it) and gone
 * after. Messages from one person in a row sit under one name; Enter sends,
 * Shift+Enter starts a new line.
 */
export function MeetingChat({
  meeting,
  selfId,
  onSay,
  onClose,
  covered = false,
  className,
}: {
  meeting: MeetingInfo;
  selfId?: string;
  /** Sends what was typed to everyone in the meeting (CallManager.say). */
  onSay: (text: string) => void;
  onClose: () => void;
  /** Out of sight (the stage's, under the meeting's board): what's said meanwhile stays unread. */
  covered?: boolean;
  className?: string;
}) {
  const t = useTranslations("meetings");
  const tc = useTranslations("common");
  const messages = useMeetingChat((chat) => chat.messages);
  const list = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  // The members change with every word of who's talking; their faces don't.
  const facesKey = JSON.stringify(meeting.members.map((one) => [one.id, one.face ?? ""]));
  const faces = useMemo(() => new Map(JSON.parse(facesKey) as [string, string][]), [facesKey]);

  useEffect(() => {
    if (covered) return;
    meetingChat.setReading(true);
    return () => meetingChat.setReading(false);
  }, [covered]);

  // Kept at the newest, unless you've scrolled up to read something older.
  useLayoutEffect(() => {
    const element = list.current;
    if (element && stuck.current) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  return (
    <aside
      className={cn(
        "squircle flex h-full flex-col overflow-hidden rounded-[22px] border border-border bg-card text-foreground [--face-ring:var(--ui-card)]",
        className,
      )}
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 ps-5 pe-2">
        <h2 className="text-[15px] font-semibold">{t("chat")}</h2>
        <IconButton label={tc("close")} size="sm" icon={<X />} onClick={onClose} />
      </header>

      <div
        ref={list}
        onScroll={(event) => {
          const element = event.currentTarget;
          stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 pb-2"
      >
        <History messages={messages} meeting={meeting.id} selfId={selfId} faces={faces} />
      </div>

      <Composer onSay={onSay} focus={!covered} onSent={() => (stuck.current = true)} />
    </aside>
  );
}

/** What was said, drawn again only when a message comes, not while you type. */
const History = memo(function History({
  messages,
  meeting,
  selfId,
  faces,
}: {
  messages: MeetingChatMessage[];
  meeting: string;
  selfId?: string;
  faces: ReadonlyMap<string, string>;
}) {
  const t = useTranslations("meetings");
  const locale = useLocale();
  const time = useMemo(() => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }), [locale]);
  return messages.length === 0 ? (
      <p className="mx-auto mt-6 max-w-[240px] text-center text-[13px] leading-relaxed text-muted-foreground">{t("chatEmpty")}</p>
    ) : (
      <ol className="flex flex-col">
        {messages.map((message, index) => {
          const before: MeetingChatMessage | undefined = messages[index - 1];
          const mine = message.from === selfId;
          if (message.kind === "board")
            return (
              <li key={message.id} className={index ? "mt-4" : "mt-1"}>
                <BoardNote meeting={meeting} by={mine ? null : message.name} at={time.format(message.at)} />
              </li>
            );
          const grouped = before?.from === message.from && !before.kind && message.at - before.at < GROUP_MS;
          return (
            <li key={message.id} className={cn("flex gap-3", grouped ? "mt-0.5" : index ? "mt-4" : "mt-1")}>
              <span className="w-8 shrink-0">
                {!grouped && <Avatar id={message.from} name={message.name} face={faces.get(message.from) || undefined} size={32} />}
              </span>
              <div className="min-w-0 flex-1">
                {!grouped && (
                  <p className="flex items-baseline gap-2 leading-tight">
                    <span className="truncate text-[13.5px] font-medium">{mine ? t("you") : message.name}</span>
                    <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{time.format(message.at)}</span>
                  </p>
                )}
                <p className={cn("whitespace-pre-wrap break-words text-[14px] leading-[1.45] text-foreground/90", !grouped && "mt-0.5")}>
                  <Linked text={message.text} />
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    );
});

/** The field: Enter sends, Shift+Enter starts a new line. Typing redraws only this. */
function Composer({ onSay, focus, onSent }: { onSay: (text: string) => void; focus: boolean; onSent: () => void }) {
  const t = useTranslations("meetings");
  const [draft, setDraft] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (focus) field.current?.focus({ preventScroll: true });
  }, [focus]);

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 132)}px`;
  }, [draft]);

  const send = () => {
    if (!draft.trim()) return;
    onSay(draft);
    setDraft("");
    onSent();
  };

  return (
    <form
        className="shrink-0 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className="squircle flex items-end gap-2 rounded-[16px] bg-muted py-1.5 pe-1.5 ps-4 transition-shadow focus-within:shadow-[0_0_0_1px_var(--ui-border)]">
          <textarea
            ref={field}
            rows={1}
            value={draft}
            maxLength={1000}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
            placeholder={t("chatPlaceholder")}
            aria-label={t("chatPlaceholder")}
            className="min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            aria-label={t("send")}
            title={t("send")}
            disabled={!draft.trim()}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-[opacity,transform] active:scale-95 disabled:cursor-default disabled:opacity-30 [&_svg]:size-4"
          >
            <ArrowUp />
          </button>
        </div>
      </form>
  );
}

/**
 * The meeting's board, opened: who opened it and when, who is on it now, and
 * the way there. Once you're on it, it says so instead.
 */
function BoardNote({ meeting, by, at }: { meeting: string; by: string | null; at: string }) {
  const t = useTranslations("meetings");
  const tBoard = useTranslations("board");
  const tDay = useTranslations("meetings.day");
  const doc = `meeting-${meeting}` as const;
  const { open, people } = useSyncExternalStore(boards.subscribe, boards.getSnapshot, boards.getServerSnapshot);
  const on = people[doc] ?? [];
  const here = open === doc;
  return (
    <div className="squircle rounded-[18px] border border-border p-3 [--face-ring:var(--ui-card)]">
      <div className="flex items-center gap-3">
        <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-muted text-foreground [&_svg]:size-[18px]">
          <Whiteboard />
        </span>
        <p className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13.5px] font-medium">{by ? t("boardOpened", { name: by }) : t("boardOpenedYou")}</span>
          <span className="mt-0.5 block text-[11.5px] tabular-nums text-muted-foreground">{at}</span>
        </p>
      </div>
      <div className="mt-3 flex h-8 items-center gap-2">
        {on.length ? (
          <>
            <AvatarStack people={on.map((id) => ({ id }))} size={22} max={4} />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{t("boardOn", { count: on.length })}</span>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{t("boardNobody")}</span>
        )}
        {here ? (
          <span className="flex shrink-0 items-center gap-1.5 px-1 text-[12.5px] font-medium text-muted-foreground">
            <Check className="size-3.5" strokeWidth={2.4} />
            {tBoard("here")}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => boards.open(doc)}
            className="squircle h-8 shrink-0 cursor-pointer rounded-[11px] bg-foreground px-3.5 text-[12.5px] font-semibold text-background outline-none transition-[opacity,transform] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97]"
          >
            {tDay("open")}
          </button>
        )}
      </div>
    </div>
  );
}
