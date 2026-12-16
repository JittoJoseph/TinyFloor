"use client";

import { Avatar, AvatarStack } from "@/components/character/Avatar";
import { useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus } from "web-shared/components/ui/icons";
import { MAIN_MEETING, type MeetingInfo, type MeetingPerson } from "shared-protocol/messages";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { useMeetings } from "@/lib/meetings";
import { Button } from "@/components/motion/button/base";
import { cn } from "web-shared/lib/utils";
import { MeetingStage } from "@/components/meetings/MeetingStage";
import { NewMeetingDialog } from "@/components/meetings/MeetingDialogs";
import { clock, useElapsed, useMeetingName, useMyMeeting } from "@/components/meetings/hooks";
import { MeetingUsageLine, VideoPausedNote } from "@/components/meetings/MeetingHours";
import { FreeToTalk, JoinPreview } from "@/components/meetings/BeforeJoining";
import { YourDay } from "@/components/meetings/YourDay";
import { usePlace } from "./place";
import { useInvite } from "./Invite";
import { useOfficeMaybe } from "./OfficeShell";

/** Space between two pills, in pixels (gap-2). */
const PILL_GAP = 8;

/**
 * Meetings, on the rail (docs/calls.md, docs/pricing.md), in an office or the
 * lobby, laid out the way Meet asks before a call, and as calm: you on the
 * left with your mic and camera; on the right "Ready to join?", the office's
 * own meeting, who's in it, the way in, and the way to a meeting of your own.
 * Under them, on the same two columns, other meetings on now (under you) and
 * who is free to talk (under the way in). At the foot, the meeting hours.
 * Inside a meeting, the page is its stage.
 */
export function MeetingsView() {
  const place = usePlace();
  const mine = useMyMeeting();
  const { meeting } = useCall();
  // Just joined, before the room's list has caught up: the stage waits a beat.
  if (meeting && mine) return <MeetingStage meeting={mine} office={place.name} />;
  return <MeetingsLobby office={place.name} />;
}

/** The two columns everything on the page sits on, so what's under lines up with what's above. */
const COLUMNS = "grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]";

function MeetingsLobby({ office }: { office: string }) {
  const t = useTranslations("meetings");
  const { meetings } = useMeetings();
  const [starting, setStarting] = useState(false);
  const main = meetings.find((one) => one.id === MAIN_MEETING) ?? {
    id: MAIN_MEETING,
    name: null,
    by: null,
    startedAt: null,
    members: [],
  };
  const others = meetings.filter((one) => one.id !== MAIN_MEETING);
  // An office always has its main meeting: none at all means the floor hasn't said yet.
  const known = meetings.length > 0;

  return (
    <div className="absolute inset-0 z-[60] overflow-y-auto bg-card">
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-5 sm:px-10">
        <VideoPausedNote className="mx-auto mt-5 w-fit max-w-full" />

        {/* The way in stays where it is, a little above the middle of the screen, whoever's below it:
            centring the whole page moved it up as the office filled and the list under it grew. */}
        <main className="flex flex-1 flex-col pb-10 pt-10 lg:pt-[clamp(2.5rem,calc(40vh-12rem),14rem)]">
          {/* The camera on the left; on the right the way in, then who's free and your day, straight down
              from it (no row to wait for under the camera). Other meetings under the camera. */}
          <div className={cn(COLUMNS, "items-start lg:grid-rows-[auto_1fr]")}>
            <div className="lg:col-start-1 lg:row-start-1">
              <JoinPreview />
            </div>
            <div className="flex min-w-0 flex-col gap-10 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:pt-8">
              <JoinMain meeting={main} office={office} known={known} onNew={() => setStarting(true)} />
              <div className="flex min-w-0 flex-col gap-8">
                <FreeToTalk />
                <YourDay />
              </div>
            </div>
            {others.length > 0 && (
              <section className="mt-4 [--face-ring:var(--ui-card)] lg:col-start-1 lg:row-start-2">
                <h2 className="mb-2 text-[12.5px] font-medium text-muted-foreground">{t("alsoOn")}</h2>
                <ul className="-mx-2">
                  {others.map((one) => (
                    <OtherMeeting key={one.id} meeting={one} office={office} />
                  ))}
                </ul>
              </section>
            )}
          </div>
        </main>

        {/* Only once the month's meetings have used their fair share: otherwise nothing to see. */}
        <MeetingUsageLine className="border-t border-border py-4" />
      </div>

      <NewMeetingDialog open={starting} onClose={() => setStarting(false)} onStarted={() => setStarting(false)} />
    </div>
  );
}

/** How long a meeting has been going. */
function Elapsed({ meeting }: { meeting: MeetingInfo }) {
  const elapsed = useElapsed(meeting.startedAt);
  return <span className="tabular-nums">{clock(elapsed)}</span>;
}

/**
 * The office's own meeting: its name, how long it's been on and how many are
 * in, who those are on one line, then the way in, and beside it the way to a
 * meeting of your own. Alone in the office, the way to bring someone in.
 */
function JoinMain({ meeting, office, known, onNew }: { meeting: MeetingInfo; office: string; known: boolean; onNew: () => void }) {
  const t = useTranslations("meetings");
  const ts = useTranslations("shell");
  const nameOf = useMeetingName();
  const invite = useInvite();
  const alone = (useOfficeMaybe()?.office.members ?? 0) <= 1;
  const live = meeting.members.length > 0;

  return (
    <section className="min-w-0 [--face-ring:var(--ui-card)]">
      <h1 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground">{nameOf(meeting, office)}</h1>
      <div className="mt-2.5 flex min-h-5 items-center gap-2 text-[13.5px] text-muted-foreground">
        {live ? (
          <>
            <Elapsed meeting={meeting} />
            <span aria-hidden>·</span>
            {t("people", { count: meeting.members.length })}
          </>
        ) : known ? (
          <>
            {t("emptyRoom")}
            {invite && alone && (
              <>
                <span aria-hidden>·</span>
                <button type="button" onClick={() => invite("meetings")} className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline">
                  {ts("invitePeople")}
                </button>
              </>
            )}
          </>
        ) : (
          // Until the floor says who's in, nothing is claimed either way.
          <span aria-hidden className="h-2.5 w-28 animate-pulse rounded-full bg-muted" />
        )}
      </div>
      {live && <PeopleLine people={meeting.members} className="mt-4" />}
      <div className="mt-7 flex flex-wrap items-center gap-2.5">
        <Button size="md" disabled={!known} onClick={() => callManager.joinMeeting(meeting.id, "meetings")} className="squircle h-12 min-w-40 rounded-[18px] px-7 text-[15px]">
          {live ? t("joinNow") : t("start")}
        </Button>
        <Button size="md" variant="secondary" onClick={onNew} className="squircle h-12 gap-2 rounded-[18px] px-5 text-[14px]">
          <Plus className="size-4" />
          {t("new")}
        </Button>
      </div>
    </section>
  );
}

/** Another meeting going on now, as one quiet row: who's in it, its name, how long and how many, and the way in. */
function OtherMeeting({ meeting, office }: { meeting: MeetingInfo; office: string }) {
  const t = useTranslations("meetings");
  const nameOf = useMeetingName();
  return (
    <li className="flex items-center gap-3 squircle rounded-[14px] px-2 py-2">
      <AvatarStack people={meeting.members} size={26} max={3} ring="var(--ui-card)" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-foreground">{nameOf(meeting, office)}</p>
        <p className="text-[12px] text-muted-foreground">
          <Elapsed meeting={meeting} /> · {t("people", { count: meeting.members.length })}
        </p>
      </div>
      <button
        type="button"
        onClick={() => callManager.joinMeeting(meeting.id, "meetings")}
        className="squircle h-8 shrink-0 cursor-pointer rounded-[12px] border border-border px-3.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted"
      >
        {t("join")}
      </button>
    </li>
  );
}

/**
 * Who is in a meeting, on one line: as many names as fit, then how many others.
 * A hidden copy of every pill is measured to know where the line runs out.
 */
function PeopleLine({ people, className }: { people: MeetingPerson[]; className?: string }) {
  const line = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(people.length);

  useLayoutEffect(() => {
    const box = line.current;
    const measured = ruler.current;
    if (!box || !measured) return;
    const measure = () => {
      const widths = [...measured.querySelectorAll<HTMLElement>("[data-pill]")].map((pill) => pill.offsetWidth);
      const others = measured.querySelector<HTMLElement>("[data-others]")?.offsetWidth ?? 0;
      const room = box.clientWidth;
      let used = 0;
      let count = 0;
      for (const [index, width] of widths.entries()) {
        const last = index === widths.length - 1;
        const next = used + (index ? PILL_GAP : 0) + width;
        // Room for this name, and for the count after it unless it's the last.
        if (next + (last ? 0 : PILL_GAP + others) > room) break;
        used = next;
        count++;
      }
      setFits(Math.max(1, count));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [people]);

  const rest = people.length - fits;
  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div ref={line} className="flex gap-2 overflow-hidden">
        {people.slice(0, fits).map((person) => (
          <Pill key={person.id} person={person} />
        ))}
        {rest > 0 && <Others count={rest} />}
      </div>
      <div ref={ruler} aria-hidden className="invisible absolute start-0 top-0 flex gap-2 whitespace-nowrap">
        {people.map((person) => (
          <Pill key={person.id} person={person} />
        ))}
        <Others count={people.length} />
      </div>
    </div>
  );
}

function Others({ count }: { count: number }) {
  const t = useTranslations("meetings");
  return (
    <span
      data-others
      className="flex h-8 shrink-0 items-center rounded-full bg-muted px-3 text-[12.5px] font-medium tabular-nums text-muted-foreground"
    >
      {t("others", { count })}
    </span>
  );
}

function Pill({ person }: { person: MeetingPerson }) {
  return (
    <span data-pill className="flex h-8 min-w-0 max-w-[12rem] shrink-0 items-center gap-2 rounded-full bg-muted pe-3 ps-1">
      <Avatar id={person.id} character={person.character} size={24} />
      <span className="truncate text-[12.5px] font-medium text-foreground">{person.name}</span>
    </span>
  );
}
