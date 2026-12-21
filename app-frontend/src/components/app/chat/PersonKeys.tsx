"use client";

import { useTranslations } from "next-intl";
import { AudioLines } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { EMOJI, Gesture } from "@/components/ProximityActions";
import { callManager, type CallFrom } from "@/lib/CallManager";
import { useFloor, waveAt } from "@/lib/floor";
import { useCall } from "@/lib/useCall";
import { usePlace } from "@/components/app/place";

/** A conversation's keys along its top: squircles, faintly filled so they read as keys before they're hovered. */
export const KEY = "squircle size-8 rounded-[12px] bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.09] hover:text-foreground [&_svg]:size-4";

/**
 * What you can do with whoever a conversation is with, over it: a wave and
 * Talk, while they're in the office and not on a call (Talk not while you're
 * on one either), then a little room before the window's own keys, if it has any.
 * Nothing while they can't be reached that way.
 */
export function PersonKeys({ id, name, from, rule = true }: { id: string; name: string; from: CallFrom; rule?: boolean }) {
  const t = useTranslations("proximity");
  const { peers, outgoing } = useCall("peers", "outgoing");
  const onFloor = useFloor().find((one) => one.id === id);
  const free = !!onFloor && onFloor.status !== "in_call";
  const canTalk = free && peers.length === 0;
  const asking = outgoing?.id === id;
  // An agent only chats: no wave or Talk for it.
  const agent = !!usePlace().people.find((one) => one.id === id)?.agent;
  if (!free || agent) return null;
  return (
    <>
      <Gesture className={KEY} label={t("wave")} onSend={() => waveAt(id, "chat")}>
        <span className={cn(EMOJI, "text-[15px]")}>👋</span>
      </Gesture>
      {canTalk && (
        <button
          type="button"
          aria-disabled={asking}
          onClick={() => !asking && callManager.invite(id, name, from)}
          className={cn(
            "squircle inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[12px] px-3 text-[13px] font-medium outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ok/40 active:scale-[0.97]",
            // The green of the office's "go", kept to a tint like the keys beside it; its words a shade deeper on light.
            "text-[color-mix(in_oklab,var(--ui-ok)_72%,black)] dark:text-ok",
            asking ? "cursor-default bg-ok/[0.08]" : "bg-ok/[0.14] hover:bg-ok/[0.22]",
          )}
        >
          <AudioLines className="size-3.5" strokeWidth={2.25} />
          {asking ? t("asking") : t("talk")}
        </button>
      )}
      {rule && <span aria-hidden className="w-1.5 shrink-0" />}
    </>
  );
}
