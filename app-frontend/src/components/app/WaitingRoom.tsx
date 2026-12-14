"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError, type SeatWait } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { character as cleanCharacter } from "@/lib/identity";
import { homePath } from "@/lib/links";
import { forgetOffice } from "@/lib/lastOffice";
import { EntryHeader, EntryShell } from "@/components/entry/EntryShell";
import { DoorScene, StageCharacter } from "@/components/entry/DoorScene";
import { QuietChoice } from "@/components/entry/DoorSteps";
import { OfficeMark } from "./OfficeMark";

/** How often the page asks whether a seat has come free, while it's open. */
const ASK_MS = 15_000;

/**
 * Outside a full office, waiting for a seat (docs/pricing.md): you at its
 * door, and where you stand. Its admins have heard you're here. The page asks
 * now and then, and whenever you come back to it, and walks you in the moment
 * you're a member; closed, an email says so instead.
 */
export function WaitingRoom({ wait, onIn }: { wait: SeatWait; onIn: () => void }) {
  const t = useTranslations("office.waiting");
  const router = useRouter();
  const { user } = useAuth();
  const [ahead, setAhead] = useState(wait.ahead);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    track("seat_wait_seen", { ahead: wait.ahead, waited_minutes: Math.round((Date.now() - wait.since) / 60_000) });
  }, [wait]);

  useEffect(() => {
    let stopped = false;
    const ask = async () => {
      if (document.hidden) return;
      try {
        const now = await api.seatWait(wait.officeId);
        if (stopped) return;
        if (now.joined) {
          track("seat_wait_admitted", { waited_minutes: Math.round((Date.now() - wait.since) / 60_000), seen: true });
          onIn();
        } else if (now.waiting) setAhead(now.waiting.ahead);
      } catch (error) {
        // Taken off the list (or it ran out): there's nothing to wait for here any more. A dropped connection just asks again.
        if (stopped || !(error instanceof ApiError) || error.status !== 404) return;
        forgetOffice(wait.officeId);
        router.replace(homePath);
      }
    };
    const timer = window.setInterval(ask, ASK_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [wait, onIn, router]);

  const leave = async () => {
    setLeaving(true);
    try {
      await api.leaveSeatWait(wait.officeId);
      track("seat_wait_left", { waited_minutes: Math.round((Date.now() - wait.since) / 60_000) });
    } finally {
      forgetOffice(wait.officeId);
      router.replace(`${homePath}?${new URLSearchParams({ left: wait.officeId })}`);
    }
  };

  return (
    <EntryShell
      backHref={homePath}
      header={
        <EntryHeader mark={<OfficeMark name={wait.officeName} size={48} />} title={t("title")} subtitle={t("body", { office: wait.officeName })} />
      }
      scene={
        <DoorScene>
          <StageCharacter character={cleanCharacter(user?.character)} />
        </DoorScene>
      }
    >
      <div className="squircle rounded-[22px] bg-foreground/[0.04] px-4 py-3.5">
        <p className="flex items-center gap-2 text-[14px] font-medium text-foreground">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-500" />
          {ahead > 0 ? t("ahead", { count: ahead }) : t("next")}
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{t("email")}</p>
      </div>
      <div className="mt-4">
        <QuietChoice onClick={leaving ? undefined : () => void leave()}>{t("leave")}</QuietChoice>
      </div>
    </EntryShell>
  );
}
