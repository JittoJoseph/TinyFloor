"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUp, X } from "web-shared/components/ui/icons";
import { Logo } from "web-shared/components/app/Logo";
import { ApiError, type HelpMessage } from "web-shared/lib/api";
import { cn } from "web-shared/lib/utils";
import { Loader } from "@/components/motion/loader";
import { help, useHelp } from "@/lib/help";
import { useWide } from "@/lib/hooks/use-wide";
import { usePlace } from "./place";

const MAX_BODY = 4000;
/** Messages from one side this close together sit as one group, with one time under it. */
const GROUP_MS = 5 * 60 * 1000;

/**
 * The conversation with the TinyFloor team, in a panel of its own: beside the
 * rail on a wide screen, the whole screen on a phone. It reads like a
 * messenger, with the team's words on the left and yours on the right, and it
 * sits apart from the office's Chat, so it's plain that only what's written
 * here reaches the team.
 */
export function HelpPanel() {
  const { shown } = useHelp();
  const wide = useWide();
  const reduce = useReducedMotion() ?? false;

  return (
    <AnimatePresence>
      {shown && (
        <motion.section
          key="help"
          role="dialog"
          aria-modal={!wide}
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }}
          exit={{ opacity: 0, scale: reduce ? 1 : 0.98, y: reduce ? 0 : 6, transition: { duration: 0.12 } }}
          style={{ transformOrigin: "bottom left" }}
          className={cn(
            "fixed z-[95] flex flex-col overflow-hidden bg-card text-foreground [--face-ring:var(--ui-card)]",
            wide
              ? // In the frame's bottom corner, by the button that opens it: 8px from both of the frame's edges, its corners following the frame's.
                "bottom-4 start-20 h-[min(560px,calc(var(--app-height)-32px))] w-[368px] rounded-[10px] border border-border shadow-[0_1px_2px_rgb(0_0_0/0.06),0_16px_40px_-16px_rgb(0_0_0/0.28)]"
              : "inset-0 pt-[env(safe-area-inset-top)]",
          )}
          onKeyDown={(event) => {
            if (event.key === "Escape") help.close();
          }}
        >
          <HelpConversation />
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function HelpConversation() {
  const t = useTranslations("help");
  const tc = useTranslations("common");
  const place = usePlace();
  const { ticket, view } = useHelp();
  const id = view?.id ?? ticket?.id;
  const closed = view?.status === "closed";
  const messages = view?.messages ?? [];

  // Read as it opens; the team's answer arrives by the chat socket (help.changed reads it again).
  useEffect(() => {
    if (id && !closed) void help.load(id);
  }, [id, closed]);

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border ps-4 pe-2">
        <Logo size={24} className="shrink-0" />
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{t("team")}</h2>
        {closed && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium text-muted-foreground">{t("closed")}</span>}
        <button
          type="button"
          aria-label={tc("close")}
          onClick={() => help.close()}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-[18px]"
        >
          <X />
        </button>
      </header>

      {id && !view ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          <Loader variant="dots" size={18} />
        </div>
      ) : (
        <Messages messages={messages} closed={closed} office={place.kind === "office" ? place.name : null} />
      )}

      <HelpComposer />
    </>
  );
}

function Messages({ messages, closed, office }: { messages: HelpMessage[]; closed: boolean; office: string | null }) {
  const t = useTranslations("help");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", month: "short", day: "numeric" });

  // Kept at the newest message as messages arrive.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length]);

  return (
    <div ref={scroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-3 pt-4">
      {/* Who sees this, said once at the top; the greeting only until the first message. */}
      <p className="text-center text-[11.5px] text-faint">
        {office ? t("seenByOffice", { office }) : t("seenByYou")}
      </p>
      {messages.length === 0 && (
        <div className="my-auto flex flex-col items-center px-6 pb-6 text-center">
          <Logo size={40} />
          <p className="mt-3 text-[15px] font-semibold tracking-tight">{t("greeting")}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("greetingNote")}</p>
        </div>
      )}

      <div className="mt-auto flex flex-col">
        {messages.map((message, index) => {
          const before = messages[index - 1];
          const after = messages[index + 1];
          const side = (one: HelpMessage | undefined) => (one ? (one.team ? "team" : one.mine ? "me" : one.author) : null);
          const first = side(before) !== side(message) || message.at - before!.at > GROUP_MS;
          const last = side(after) !== side(message) || after!.at - message.at > GROUP_MS;
          const newDay = !before || new Date(before.at).toDateString() !== new Date(message.at).toDateString();
          const mine = message.mine && !message.team;
          return (
            <Fragment key={message.id}>
              {newDay && <p className="mb-3 mt-2 text-center text-[11.5px] font-medium text-faint">{day.format(message.at)}</p>}
              <div className={cn("flex items-end gap-2", mine ? "justify-end" : "justify-start", first ? "mt-3" : "mt-1")}>
                {!mine && (
                  <span className="w-6 shrink-0">{last && message.team ? <Logo size={24} /> : last ? <Initial name={message.name} /> : null}</span>
                )}
                <div className={cn("flex max-w-[78%] flex-col", mine ? "items-end" : "items-start")}>
                  {first && !mine && <span className="mb-1 px-1 text-[11.5px] font-medium text-muted-foreground">{message.team ? t("team") : message.name}</span>}
                  <p
                    className={cn(
                      "whitespace-pre-wrap break-words px-3 py-2 text-[13.5px] leading-[1.45]",
                      mine ? "rounded-[14px] rounded-ee-[4px] bg-foreground text-background" : "rounded-[14px] rounded-es-[4px] bg-muted text-foreground",
                    )}
                  >
                    {message.body}
                  </p>
                  {last && <span className="mt-1 px-1 text-[11px] tabular-nums text-faint">{time.format(message.at)}</span>}
                </div>
              </div>
            </Fragment>
          );
        })}
        {closed && <p className="mt-5 text-center text-[12.5px] leading-relaxed text-muted-foreground">{t("closedNote")}</p>}
      </div>
    </div>
  );
}

/** A teammate in the conversation, by the first letter of their name. */
function Initial({ name }: { name: string }) {
  return (
    <span className="flex size-6 items-center justify-center rounded-full bg-foreground/[0.08] text-[11px] font-semibold text-muted-foreground">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/** A plain box to write in: Enter sends, Shift+Enter starts a new line. */
function HelpComposer() {
  const t = useTranslations("help");
  const [text, setText] = useState("");
  const [failed, setFailed] = useState<"error" | "slowDown" | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const ready = text.trim().length > 0;

  useEffect(() => {
    // Opening the panel is for writing.
    box.current?.focus();
  }, []);
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = `${Math.min(area.scrollHeight, 132)}px`;
  }, [text]);

  const send = () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    setFailed(null);
    help.say(body).catch((error) => {
      setText(body);
      setFailed(error instanceof ApiError && error.status === 429 ? "slowDown" : "error");
    });
  };

  return (
    <div className="shrink-0 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-1">
      {failed && <p className="pb-1.5 text-[12px] text-destructive">{t(failed)}</p>}
      <div className="flex items-end gap-2 rounded-[14px] border border-border bg-background py-1.5 pe-1.5 ps-3 transition-[border-color,box-shadow] focus-within:border-border-strong focus-within:shadow-[0_0_0_3px_var(--ui-muted)]">
        <textarea
          ref={box}
          rows={1}
          value={text}
          maxLength={MAX_BODY}
          placeholder={t("message")}
          aria-label={t("message")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          className="max-h-[132px] min-h-[30px] flex-1 resize-none bg-transparent py-[5px] text-[13.5px] leading-[1.45] text-foreground outline-none placeholder:text-faint"
        />
        <button
          type="button"
          aria-label={t("send")}
          disabled={!ready}
          onClick={send}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[8px] bg-foreground text-background outline-none transition-[opacity,transform] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95 disabled:cursor-default disabled:opacity-25 [&_svg]:size-4"
        >
          <ArrowUp />
        </button>
      </div>
    </div>
  );
}
